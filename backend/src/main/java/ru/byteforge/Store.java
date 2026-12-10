package ru.byteforge;

import org.h2.tools.RunScript;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.sql.*;
import java.time.OffsetDateTime;
import java.util.*;

/** One embedded database connection. Synchronized operations serialize writes for this local MVP. */
final class Store implements AutoCloseable {
    private final Connection db;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String POST_SELECT = "SELECT p.*, u.username, (SELECT COUNT(*) FROM post_likes l WHERE l.post_id=p.id) AS like_count FROM posts p JOIN users u ON u.id=p.author_id ";

    Store(String url) throws SQLException, IOException {
        db = DriverManager.getConnection(url, "sa", "");
        try (Reader script = new InputStreamReader(Objects.requireNonNull(
                Store.class.getResourceAsStream("/schema.sql")), StandardCharsets.UTF_8)) {
            RunScript.execute(db, script);
        }
    }

    private PreparedStatement query(String sql, Object... args) throws SQLException {
        PreparedStatement stmt = db.prepareStatement(sql);
        for (int i = 0; i < args.length; i++) stmt.setObject(i + 1, args[i]);
        return stmt;
    }

    private String scalar(String sql, Object... args) throws SQLException {
        try (var stmt = query(sql, args); var rs = stmt.executeQuery()) {
            return rs.next() ? rs.getString(1) : null;
        }
    }

    private static String digest(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            var hex = new StringBuilder(64);
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    synchronized Map<?, ?> login(String name) throws SQLException { return issueSession(name); }

    private Map<?, ?> issueSession(String name) throws SQLException {
        String id = null;
        try (var stmt = query("SELECT id, username FROM users WHERE username=?", name); var rs = stmt.executeQuery()) {
            if (rs.next()) { id = rs.getString("id"); name = rs.getString("username"); }
        }
        if (id == null) {
            id = "u_" + UUID.randomUUID();
            try (var stmt = query("INSERT INTO users(id, username) VALUES (?, ?)", id, name)) { stmt.executeUpdate(); }
        }
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        try (var stmt = query("INSERT INTO sessions(token_hash,user_id) VALUES (?,?)", digest(token), id)) { stmt.executeUpdate(); }
        return Map.of("user", Map.of("id", id, "username", name), "token", token);
    }

    private static String passwordHash(String password, byte[] salt) {
        try {
            javax.crypto.SecretKeyFactory factory = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            byte[] hash = factory.generateSecret(new javax.crypto.spec.PBEKeySpec(password.toCharArray(), salt, 120000, 256)).getEncoded();
            return Base64.getEncoder().encodeToString(salt) + ":" + Base64.getEncoder().encodeToString(hash);
        } catch (java.security.GeneralSecurityException e) { throw new IllegalStateException(e); }
    }

    synchronized Map<?, ?> register(String name, String password) throws SQLException {
        if (scalar("SELECT id FROM users WHERE username=?", name) != null) throw new ApiError(409, "Такой никнейм уже занят");
        String id = "u_" + UUID.randomUUID(); byte[] salt = new byte[16]; RANDOM.nextBytes(salt);
        try (var stmt = query("INSERT INTO users(id,username,password_hash) VALUES (?,?,?)", id, name, passwordHash(password, salt))) { stmt.executeUpdate(); }
        return issueSession(name);
    }

    synchronized Map<?, ?> loginWithPassword(String name, String password) throws SQLException {
        String id = null, canonical = null, encoded = null;
        try (var stmt = query("SELECT id,username,password_hash FROM users WHERE username=?", name); var rs = stmt.executeQuery()) {
            if (rs.next()) { id=rs.getString("id"); canonical=rs.getString("username"); encoded=rs.getString("password_hash"); }
        }
        if (id == null || encoded == null) throw new ApiError(401, "Неверный никнейм или пароль");
        String[] parts = encoded.split(":", 2);
        try {
            String actual = passwordHash(password, Base64.getDecoder().decode(parts[0]));
            if (!MessageDigest.isEqual(actual.getBytes(StandardCharsets.UTF_8), encoded.getBytes(StandardCharsets.UTF_8))) throw new ApiError(401, "Неверный никнейм или пароль");
        } catch (IllegalArgumentException ex) { throw new ApiError(401, "Неверный никнейм или пароль"); }
        return issueSession(canonical);
    }

    synchronized String authenticate(String header) throws SQLException {
        if (header != null && header.matches("(?i:Bearer) [A-Za-z0-9_-]{43}")) {
            String id = scalar("SELECT user_id FROM sessions WHERE token_hash=?", digest(header.substring(7)));
            if (id != null) return id;
        }
        throw new ApiError(401, "Нужно войти в аккаунт");
    }

    synchronized List<Object> categories() throws SQLException {
        String sql = "SELECT c.id,c.title,c.description,COUNT(p.id) AS total FROM categories c "
                + "LEFT JOIN posts p ON p.category_id=c.id GROUP BY c.id,c.title,c.description,c.position ORDER BY c.position";
        List<Object> result = new ArrayList<>();
        try (var stmt = query(sql); var rs = stmt.executeQuery()) {
            while (rs.next()) result.add(Map.of("id", rs.getString("id"), "title", rs.getString("title"),
                    "description", rs.getString("description"), "postCount", rs.getLong("total")));
        }
        return result;
    }

    private static Map<?, ?> post(ResultSet rs) throws SQLException {
        return Map.of("id", "p_" + rs.getLong("id"), "title", rs.getString("title"), "body", rs.getString("body"),
                "categoryId", rs.getString("category_id"), "authorId", rs.getString("author_id"),
                "author", rs.getString("username"), "createdAt", rs.getObject("created_at", OffsetDateTime.class).toInstant().toString(), "likeCount", rs.getLong("like_count"));
    }

    synchronized List<Object> posts(String category) throws SQLException {
        String order = " ORDER BY p.created_at DESC,p.id DESC";
        List<Object> result = new ArrayList<>();
        try (var stmt = category == null ? query(POST_SELECT + order) : query(POST_SELECT + "WHERE p.category_id=?" + order, category);
             var rs = stmt.executeQuery()) {
            while (rs.next()) result.add(post(rs));
        }
        return result;
    }

    synchronized Map<?, ?> create(String title, String body, String category, String authorId) throws SQLException {
        if (scalar("SELECT id FROM categories WHERE id=?", category) == null) throw new ApiError(422, "Такой категории не существует");
        try (var stmt = db.prepareStatement("INSERT INTO posts(title,body,category_id,author_id) VALUES (?,?,?,?)", new String[]{"ID"})) {
            stmt.setString(1, title); stmt.setString(2, body); stmt.setString(3, category); stmt.setString(4, authorId);
            stmt.executeUpdate();
            try (var keys = stmt.getGeneratedKeys()) {
                keys.next();
                try (var read = query(POST_SELECT + "WHERE p.id=?", keys.getLong(1)); var rs = read.executeQuery()) {
                    rs.next(); return post(rs);
                }
            }
        }
    }

    synchronized Map<?, ?> delete(String id, String authorId) throws SQLException {
        long key;
        try {
            if (!id.matches("p_[1-9][0-9]*")) throw new NumberFormatException();
            key = Long.parseLong(id.substring(2));
        } catch (NumberFormatException e) { throw new ApiError(404, "Пост не найден"); }
        try (var stmt = query("DELETE FROM posts WHERE id=? AND author_id=?", key, authorId)) {
            if (stmt.executeUpdate() == 1) return Map.of("ok", true, "id", id);
        }
        if (scalar("SELECT id FROM posts WHERE id=?", key) == null) throw new ApiError(404, "Пост не найден");
        throw new ApiError(403, "Можно удалять только свои посты");
    }

    private static long postKey(String id) {
        try { if (!id.matches("p_[1-9][0-9]*")) throw new NumberFormatException(); return Long.parseLong(id.substring(2)); }
        catch (NumberFormatException e) { throw new ApiError(404, "Пост не найден"); }
    }

    synchronized List<Object> comments(String postId) throws SQLException {
        long key=postKey(postId); if (scalar("SELECT id FROM posts WHERE id=?", key)==null) throw new ApiError(404,"Пост не найден");
        List<Object> out=new ArrayList<>();
        try(var stmt=query("SELECT c.id,c.body,c.author_id,u.username,c.created_at FROM comments c JOIN users u ON u.id=c.author_id WHERE c.post_id=? ORDER BY c.created_at,c.id",key); var rs=stmt.executeQuery()) {
            while(rs.next()) out.add(Map.of("id","c_"+rs.getLong("id"),"postId",postId,"body",rs.getString("body"),"authorId",rs.getString("author_id"),"author",rs.getString("username"),"createdAt",rs.getObject("created_at",OffsetDateTime.class).toInstant().toString()));
        } return out;
    }
    synchronized Map<?,?> addComment(String postId,String body,String user) throws SQLException {
        long key=postKey(postId); if(scalar("SELECT id FROM posts WHERE id=?",key)==null) throw new ApiError(404,"Пост не найден");
        try(var stmt=db.prepareStatement("INSERT INTO comments(post_id,author_id,body) VALUES(?,?,?)",new String[]{"ID"})) { stmt.setLong(1,key);stmt.setString(2,user);stmt.setString(3,body);stmt.executeUpdate(); try(var keys=stmt.getGeneratedKeys()){keys.next(); String cid="c_"+keys.getLong(1); return Map.of("id",cid,"postId",postId,"body",body,"authorId",user,"author",scalar("SELECT username FROM users WHERE id=?",user),"createdAt",OffsetDateTime.now().toString()); } }
    }
    synchronized Map<?,?> deleteComment(String id,String user) throws SQLException {
        long key; try{if(!id.matches("c_[1-9][0-9]*"))throw new NumberFormatException();key=Long.parseLong(id.substring(2));}catch(NumberFormatException e){throw new ApiError(404,"Комментарий не найден");}
        try(var stmt=query("DELETE FROM comments WHERE id=? AND author_id=?",key,user)){if(stmt.executeUpdate()==1)return Map.of("ok",true,"id",id);}
        if(scalar("SELECT id FROM comments WHERE id=?",key)==null)throw new ApiError(404,"Комментарий не найден"); throw new ApiError(403,"Можно удалять только свои комментарии");
    }
    synchronized Map<?,?> toggleLike(String postId,String user) throws SQLException {
        long key=postKey(postId); if(scalar("SELECT id FROM posts WHERE id=?",key)==null)throw new ApiError(404,"Пост не найден");
        boolean liked=scalar("SELECT user_id FROM post_likes WHERE post_id=? AND user_id=?",key,user)!=null;
        if(liked){try(var stmt=query("DELETE FROM post_likes WHERE post_id=? AND user_id=?",key,user)){stmt.executeUpdate();}}else{try(var stmt=query("INSERT INTO post_likes(post_id,user_id) VALUES(?,?)",key,user)){stmt.executeUpdate();}}
        return Map.of("liked",!liked,"likeCount",Long.parseLong(scalar("SELECT COUNT(*) FROM post_likes WHERE post_id=?",key)));
    }
    synchronized List<Object> communities() throws SQLException {
        List<Object> out=new ArrayList<>();try(var stmt=query("SELECT c.id,c.name,c.description,c.creator_id,u.username,c.created_at FROM communities c JOIN users u ON u.id=c.creator_id ORDER BY c.created_at DESC,c.id DESC");var rs=stmt.executeQuery()){
            while(rs.next())out.add(Map.of("id","g_"+rs.getLong("id"),"name",rs.getString("name"),"description",rs.getString("description"),"creatorId",rs.getString("creator_id"),"creator",rs.getString("username"),"createdAt",rs.getObject("created_at",OffsetDateTime.class).toInstant().toString()));}return out;
    }
    synchronized Map<?,?> createCommunity(String name,String description,String creator) throws SQLException {
        if(scalar("SELECT id FROM communities WHERE LOWER(name)=LOWER(?)",name)!=null)throw new ApiError(409,"Сообщество с таким названием уже существует");
        try(var stmt=db.prepareStatement("INSERT INTO communities(name,description,creator_id) VALUES(?,?,?)",new String[]{"ID"})){stmt.setString(1,name);stmt.setString(2,description);stmt.setString(3,creator);stmt.executeUpdate();try(var keys=stmt.getGeneratedKeys()){keys.next();return Map.of("id","g_"+keys.getLong(1),"name",name,"description",description,"creatorId",creator,"creator",scalar("SELECT username FROM users WHERE id=?",creator),"createdAt",OffsetDateTime.now().toString());}}
    }

    public synchronized void close() throws SQLException { db.close(); }
}
