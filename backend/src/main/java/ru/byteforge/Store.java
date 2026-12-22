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

    /**
     * Базовый SELECT поста. Первый параметр (?) — id зрителя для «моего голоса».
     * Счётчики голосов и комментариев считаются подзапросами, поэтому лента
     * и страница поста отдают одинаковые данные.
     */
    private static final String POST_SELECT =
        "SELECT p.*, u.username, g.name AS community_name, " +
        "COALESCE(v.up,0) AS upvotes, COALESCE(v.down,0) AS downvotes, " +
        "(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) AS comment_count, " +
        "(SELECT pv.vote_value FROM post_votes pv WHERE pv.post_id=p.id AND pv.user_id=?) AS my_vote " +
        "FROM posts p JOIN users u ON u.id=p.author_id " +
        "LEFT JOIN communities g ON g.id=p.community_id " +
        "LEFT JOIN (SELECT post_id, " +
        "SUM(CASE WHEN vote_value=1 THEN 1 ELSE 0 END) AS up, " +
        "SUM(CASE WHEN vote_value=-1 THEN 1 ELSE 0 END) AS down " +
        "FROM post_votes GROUP BY post_id) v ON v.post_id=p.id ";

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

    /* ------------------------------------------------------------------ */
    /* Аутентификация: e-mail + пароль (пароль хранится как PBKDF2-хеш)    */
    /* ------------------------------------------------------------------ */

    /** PBKDF2-HMAC-SHA256, 120 000 итераций. Формат хранения: base64(salt):base64(hash). */
    private static String passwordHash(String password, byte[] salt) {
        try {
            javax.crypto.SecretKeyFactory factory = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            byte[] hash = factory.generateSecret(new javax.crypto.spec.PBEKeySpec(password.toCharArray(), salt, 120000, 256)).getEncoded();
            return Base64.getEncoder().encodeToString(salt) + ":" + Base64.getEncoder().encodeToString(hash);
        } catch (java.security.GeneralSecurityException e) { throw new IllegalStateException(e); }
    }

    private static boolean passwordMatches(String password, String encoded) {
        if (encoded == null || encoded.indexOf(':') < 0) return false;
        String[] parts = encoded.split(":", 2);
        try {
            String actual = passwordHash(password, Base64.getDecoder().decode(parts[0]));
            return MessageDigest.isEqual(actual.getBytes(StandardCharsets.UTF_8), encoded.getBytes(StandardCharsets.UTF_8));
        } catch (IllegalArgumentException e) { return false; }
    }

    /** Регистрация: никнейм + e-mail + пароль. Если ник занимает «старый» аккаунт без
     *  e-mail/пароля (созданный в эпоху входа по никнейму) — аккаунт «апгрейдится» с
     *  сохранением id, постов и комментариев. Иначе занятый ник/почта → 409. */
    synchronized Map<?, ?> register(String username, String email, String password) throws SQLException {
        String mail = email.toLowerCase(Locale.ROOT);
        String existingId = null, existingEmail = null, existingHash = null;
        try (var stmt = query("SELECT id, email, password_hash FROM users WHERE username=?", username); var rs = stmt.executeQuery()) {
            if (rs.next()) { existingId = rs.getString("id"); existingEmail = rs.getString("email"); existingHash = rs.getString("password_hash"); }
        }
        byte[] salt = new byte[16]; RANDOM.nextBytes(salt);
        String encoded = passwordHash(password, salt);
        if (existingId != null) {
            boolean legacy = existingEmail == null && existingHash == null;
            if (!legacy) throw new ApiError(409, "Такой никнейм уже занят");
            if (scalar("SELECT id FROM users WHERE email=?", mail) != null) throw new ApiError(409, "Эта почта уже используется");
            try (var stmt = query("UPDATE users SET email=?, password_hash=? WHERE id=?", mail, encoded, existingId)) { stmt.executeUpdate(); }
            return issueSession(existingId);
        }
        if (scalar("SELECT id FROM users WHERE email=?", mail) != null) throw new ApiError(409, "Эта почта уже используется");
        String id = "u_" + UUID.randomUUID();
        try (var stmt = query("INSERT INTO users(id, username, email, password_hash) VALUES (?,?,?,?)", id, username, mail, encoded)) { stmt.executeUpdate(); }
        return issueSession(id);
    }

    /** Вход по e-mail + паролю. Неверная почта или пароль — одинаковый ответ 401. */
    synchronized Map<?, ?> login(String email, String password) throws SQLException {
        String mail = email.toLowerCase(Locale.ROOT);
        String id = null, encoded = null;
        try (var stmt = query("SELECT id, password_hash FROM users WHERE email=?", mail); var rs = stmt.executeQuery()) {
            if (rs.next()) { id = rs.getString("id"); encoded = rs.getString("password_hash"); }
        }
        if (id == null || !passwordMatches(password, encoded)) throw new ApiError(401, "Неверный e-mail или пароль");
        return issueSession(id);
    }

    private Map<?, ?> issueSession(String userId) throws SQLException {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        try (var stmt = query("INSERT INTO sessions(token_hash,user_id) VALUES (?,?)", digest(token), userId)) { stmt.executeUpdate(); }
        return Map.of("user", userDto(userId), "token", token);
    }

    private Map<?, ?> userDto(String id) throws SQLException {
        try (var stmt = query("SELECT id, username, email, bio, created_at FROM users WHERE id=?", id); var rs = stmt.executeQuery()) {
            rs.next();
            Map<String, Object> user = new LinkedHashMap<>();
            user.put("id", rs.getString("id"));
            user.put("username", rs.getString("username"));
            user.put("email", rs.getString("email"));
            user.put("bio", rs.getString("bio") == null ? "" : rs.getString("bio"));
            user.put("createdAt", rs.getObject("created_at", OffsetDateTime.class).toInstant().toString());
            return user;
        }
    }

    synchronized String authenticate(String header) throws SQLException {
        String id = resolveToken(header);
        if (id != null) return id;
        throw new ApiError(401, "Нужно войти в аккаунт");
    }

    /** Возвращает id пользователя по заголовку Authorization или null (для необязательного доступа). */
    synchronized String optionalUser(String header) throws SQLException {
        return resolveToken(header);
    }

    private String resolveToken(String header) throws SQLException {
        if (header != null && header.matches("(?i:Bearer) [A-Za-z0-9_-]{43}")) {
            return scalar("SELECT user_id FROM sessions WHERE token_hash=?", digest(header.substring(7)));
        }
        return null;
    }

    /* ------------------------------------------------------------------ */
    /* Категории                                                           */
    /* ------------------------------------------------------------------ */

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

    /* ------------------------------------------------------------------ */
    /* Посты                                                               */
    /* ------------------------------------------------------------------ */

    private static Map<?, ?> post(ResultSet rs) throws SQLException {
        long up = rs.getLong("upvotes");
        long down = rs.getLong("downvotes");
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", "p_" + rs.getLong("id"));
        m.put("title", rs.getString("title"));
        m.put("body", rs.getString("body"));
        m.put("categoryId", rs.getString("category_id"));
        m.put("communityId", rs.getObject("community_id") == null ? null : "g_" + rs.getLong("community_id"));
        m.put("communityName", rs.getString("community_name"));
        m.put("authorId", rs.getString("author_id"));
        m.put("author", rs.getString("username"));
        m.put("createdAt", rs.getObject("created_at", OffsetDateTime.class).toInstant().toString());
        m.put("score", up - down);
        m.put("upvotes", up);
        m.put("downvotes", down);
        m.put("myVote", rs.getInt("my_vote"));
        m.put("commentCount", rs.getLong("comment_count"));
        return m;
    }

    synchronized List<Object> posts(String categoryId, String communityId, String sort, String viewerId) throws SQLException {
        String viewer = viewerId == null ? "" : viewerId;
        StringBuilder sql = new StringBuilder(POST_SELECT);
        List<Object> args = new ArrayList<>();
        args.add(viewer);
        List<String> conditions = new ArrayList<>();
        if (categoryId != null && !categoryId.isEmpty()) {
            conditions.add("p.category_id=?");
            args.add(categoryId);
        }
        if (communityId != null && !communityId.isEmpty()) {
            Long key = parseCommunityKey(communityId);
            conditions.add("p.community_id=?");
            args.add(key);
        }
        if (!conditions.isEmpty()) sql.append("WHERE ").append(String.join(" AND ", conditions)).append(" ");
        String order = "top".equals(sort)
                ? " ORDER BY (COALESCE(v.up,0)-COALESCE(v.down,0)) DESC, p.created_at DESC, p.id DESC"
                : " ORDER BY p.created_at DESC, p.id DESC";
        sql.append(order);

        List<Object> result = new ArrayList<>();
        try (var stmt = query(sql.toString(), args.toArray()); var rs = stmt.executeQuery()) {
            while (rs.next()) result.add(post(rs));
        }
        return result;
    }

    private Map<?, ?> readPost(long key, String viewerId) throws SQLException {
        String viewer = viewerId == null ? "" : viewerId;
        try (var stmt = query(POST_SELECT + "WHERE p.id=?", viewer, key); var rs = stmt.executeQuery()) {
            if (!rs.next()) throw new ApiError(404, "Пост не найден");
            return post(rs);
        }
    }

    synchronized Map<?, ?> create(String title, String body, String categoryId, String communityId, String authorId) throws SQLException {
        if (scalar("SELECT id FROM categories WHERE id=?", categoryId) == null) throw new ApiError(422, "Такой категории не существует");
        Long communityKey = null;
        if (communityId != null && !communityId.isEmpty()) {
            communityKey = parseCommunityKey(communityId);
            if (scalar("SELECT id FROM communities WHERE id=?", communityKey) == null) throw new ApiError(422, "Такого сообщества не существует");
        }
        try (var stmt = db.prepareStatement("INSERT INTO posts(title,body,category_id,community_id,author_id) VALUES (?,?,?,?,?)", new String[]{"ID"})) {
            stmt.setString(1, title); stmt.setString(2, body); stmt.setString(3, categoryId);
            if (communityKey == null) stmt.setObject(4, null); else stmt.setLong(4, communityKey);
            stmt.setString(5, authorId);
            stmt.executeUpdate();
            try (var keys = stmt.getGeneratedKeys()) {
                keys.next();
                return readPost(keys.getLong(1), authorId);
            }
        }
    }

    synchronized Map<?, ?> delete(String id, String authorId) throws SQLException {
        long key = parsePostKey(id);
        // Комментарии, голоса удаляются каскадом (ON DELETE CASCADE), связь с сообществом — SET NULL.
        try (var stmt = query("DELETE FROM posts WHERE id=? AND author_id=?", key, authorId)) {
            if (stmt.executeUpdate() == 1) return Map.of("ok", true, "id", id);
        }
        if (scalar("SELECT id FROM posts WHERE id=?", key) == null) throw new ApiError(404, "Пост не найден");
        throw new ApiError(403, "Можно удалять только свои посты");
    }

    private static long parsePostKey(String id) {
        try { if (!id.matches("p_[1-9][0-9]*")) throw new NumberFormatException(); return Long.parseLong(id.substring(2)); }
        catch (NumberFormatException e) { throw new ApiError(404, "Пост не найден"); }
    }

    /* ------------------------------------------------------------------ */
    /* Голоса (upvote / downvote)                                          */
    /* ------------------------------------------------------------------ */

    synchronized Map<?, ?> vote(String postId, int value, String userId) throws SQLException {
        long key = parsePostKey(postId);
        if (scalar("SELECT id FROM posts WHERE id=?", key) == null) throw new ApiError(404, "Пост не найден");
        if (value != 1 && value != -1 && value != 0) throw new ApiError(422, "Недопустимое значение голоса");
        Integer existing = null;
        try (var stmt = query("SELECT vote_value FROM post_votes WHERE post_id=? AND user_id=?", key, userId); var rs = stmt.executeQuery()) {
            if (rs.next()) existing = rs.getInt(1);
        }
        if (value == 0 || (existing != null && existing == value)) {
            // Повторный клик по тому же голосу или явная отмена — убираем голос.
            try (var stmt = query("DELETE FROM post_votes WHERE post_id=? AND user_id=?", key, userId)) { stmt.executeUpdate(); }
        } else {
            try (var stmt = query("MERGE INTO post_votes(post_id, user_id, vote_value) KEY(post_id, user_id) VALUES(?,?,?)", key, userId, value)) {
                stmt.executeUpdate();
            }
        }
        return voteState(key, userId);
    }

    private Map<?, ?> voteState(long key, String userId) throws SQLException {
        long up = 0, down = 0;
        try (var stmt = query("SELECT vote_value FROM post_votes WHERE post_id=?", key); var rs = stmt.executeQuery()) {
            while (rs.next()) { int v = rs.getInt(1); if (v == 1) up++; else if (v == -1) down++; }
        }
        int mine = userId == null ? 0 : (int) parseLongSafe(scalar("SELECT vote_value FROM post_votes WHERE post_id=? AND user_id=?", key, userId));
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("score", up - down);
        m.put("upvotes", up);
        m.put("downvotes", down);
        m.put("myVote", mine);
        return m;
    }

    private static long parseLongSafe(String s) { try { return s == null ? 0 : Long.parseLong(s); } catch (NumberFormatException e) { return 0; } }

    /* ------------------------------------------------------------------ */
    /* Комментарии                                                        */
    /* ------------------------------------------------------------------ */

    synchronized List<Object> comments(String postId) throws SQLException {
        long key = parsePostKey(postId);
        if (scalar("SELECT id FROM posts WHERE id=?", key) == null) throw new ApiError(404, "Пост не найден");
        List<Object> out = new ArrayList<>();
        try (var stmt = query("SELECT c.id,c.body,c.author_id,u.username,c.created_at FROM comments c JOIN users u ON u.id=c.author_id WHERE c.post_id=? ORDER BY c.created_at,c.id", key); var rs = stmt.executeQuery()) {
            while (rs.next()) out.add(Map.of("id", "c_" + rs.getLong("id"), "postId", postId, "body", rs.getString("body"), "authorId", rs.getString("author_id"), "author", rs.getString("username"), "createdAt", rs.getObject("created_at", OffsetDateTime.class).toInstant().toString()));
        }
        return out;
    }

    synchronized Map<?, ?> addComment(String postId, String body, String user) throws SQLException {
        long key = parsePostKey(postId);
        if (scalar("SELECT id FROM posts WHERE id=?", key) == null) throw new ApiError(404, "Пост не найден");
        try (var stmt = db.prepareStatement("INSERT INTO comments(post_id,author_id,body) VALUES(?,?,?)", new String[]{"ID"})) {
            stmt.setLong(1, key); stmt.setString(2, user); stmt.setString(3, body); stmt.executeUpdate();
            try (var keys = stmt.getGeneratedKeys()) {
                keys.next(); String cid = "c_" + keys.getLong(1);
                return Map.of("id", cid, "postId", postId, "body", body, "authorId", user,
                        "author", scalar("SELECT username FROM users WHERE id=?", user), "createdAt", OffsetDateTime.now().toString());
            }
        }
    }

    synchronized Map<?, ?> deleteComment(String id, String user) throws SQLException {
        long key; try { if (!id.matches("c_[1-9][0-9]*")) throw new NumberFormatException(); key = Long.parseLong(id.substring(2)); }
        catch (NumberFormatException e) { throw new ApiError(404, "Комментарий не найден"); }
        try (var stmt = query("DELETE FROM comments WHERE id=? AND author_id=?", key, user)) {
            if (stmt.executeUpdate() == 1) return Map.of("ok", true, "id", id);
        }
        if (scalar("SELECT id FROM comments WHERE id=?", key) == null) throw new ApiError(404, "Комментарий не найден");
        throw new ApiError(403, "Можно удалять только свои комментарии");
    }

    /* ------------------------------------------------------------------ */
    /* Сообщества                                                          */
    /* ------------------------------------------------------------------ */

    private static long parseCommunityKey(String id) {
        try { if (!id.matches("g_[1-9][0-9]*")) throw new NumberFormatException(); return Long.parseLong(id.substring(2)); }
        catch (NumberFormatException e) { throw new ApiError(404, "Сообщество не найдено"); }
    }

    private static final String COMMUNITY_SELECT =
        "SELECT g.*, u.username, " +
        "(SELECT COUNT(*) FROM community_members m WHERE m.community_id=g.id) AS member_count, " +
        "(SELECT COUNT(*) FROM posts p WHERE p.community_id=g.id) AS post_count " +
        "FROM communities g JOIN users u ON u.id=g.creator_id ";

    private static Map<?, ?> community(ResultSet rs, boolean isMember) throws SQLException {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", "g_" + rs.getLong("id"));
        m.put("name", rs.getString("name"));
        m.put("description", rs.getString("description"));
        m.put("creatorId", rs.getString("creator_id"));
        m.put("creator", rs.getString("username"));
        m.put("createdAt", rs.getObject("created_at", OffsetDateTime.class).toInstant().toString());
        m.put("memberCount", rs.getLong("member_count"));
        m.put("postCount", rs.getLong("post_count"));
        m.put("isMember", isMember);
        return m;
    }

    synchronized List<Object> communities(String viewerId) throws SQLException {
        List<Object> out = new ArrayList<>();
        try (var stmt = query(COMMUNITY_SELECT + "ORDER BY g.created_at DESC,g.id DESC"); var rs = stmt.executeQuery()) {
            while (rs.next()) out.add(community(rs, isMember(rs.getLong("id"), viewerId)));
        }
        return out;
    }

    synchronized Map<?, ?> community(String id, String viewerId) throws SQLException {
        long key = parseCommunityKey(id);
        try (var stmt = query(COMMUNITY_SELECT + "WHERE g.id=?", key); var rs = stmt.executeQuery()) {
            if (!rs.next()) throw new ApiError(404, "Сообщество не найдено");
            return community(rs, isMember(key, viewerId));
        }
    }

    private boolean isMember(long communityKey, String userId) throws SQLException {
        if (userId == null) return false;
        return scalar("SELECT user_id FROM community_members WHERE community_id=? AND user_id=?", communityKey, userId) != null;
    }

    synchronized Map<?, ?> createCommunity(String name, String description, String creator) throws SQLException {
        if (scalar("SELECT id FROM communities WHERE LOWER(name)=LOWER(?)", name) != null) throw new ApiError(409, "Сообщество с таким названием уже существует");
        long key;
        try (var stmt = db.prepareStatement("INSERT INTO communities(name,description,creator_id) VALUES(?,?,?)", new String[]{"ID"})) {
            stmt.setString(1, name); stmt.setString(2, description); stmt.setString(3, creator);
            stmt.executeUpdate();
            try (var keys = stmt.getGeneratedKeys()) { keys.next(); key = keys.getLong(1); }
        }
        // Создатель автоматически становится участником.
        try (var stmt = query("MERGE INTO community_members(community_id,user_id) KEY(community_id,user_id) VALUES(?,?)", key, creator)) { stmt.executeUpdate(); }
        return community("g_" + key, creator);
    }

    synchronized Map<?, ?> joinCommunity(String id, String user) throws SQLException {
        long key = parseCommunityKey(id);
        if (scalar("SELECT id FROM communities WHERE id=?", key) == null) throw new ApiError(404, "Сообщество не найдено");
        try (var stmt = query("MERGE INTO community_members(community_id,user_id) KEY(community_id,user_id) VALUES(?,?)", key, user)) { stmt.executeUpdate(); }
        return community("g_" + key, user);
    }

    synchronized Map<?, ?> leaveCommunity(String id, String user) throws SQLException {
        long key = parseCommunityKey(id);
        if (scalar("SELECT id FROM communities WHERE id=?", key) == null) throw new ApiError(404, "Сообщество не найдено");
        try (var stmt = query("DELETE FROM community_members WHERE community_id=? AND user_id=?", key, user)) { stmt.executeUpdate(); }
        return community("g_" + key, user);
    }

    /* ------------------------------------------------------------------ */
    /* Профиль                                                             */
    /* ------------------------------------------------------------------ */

    synchronized Map<?, ?> profile(String userId) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", userDto(userId));
        out.put("postCount", parseLongSafe(scalar("SELECT COUNT(*) FROM posts WHERE author_id=?", userId)));
        out.put("commentCount", parseLongSafe(scalar("SELECT COUNT(*) FROM comments WHERE author_id=?", userId)));
        List<Object> mine = new ArrayList<>();
        try (var stmt = query(POST_SELECT + "WHERE p.author_id=? ORDER BY p.created_at DESC,p.id DESC", userId, userId); var rs = stmt.executeQuery()) {
            while (rs.next()) mine.add(post(rs));
        }
        out.put("posts", mine);
        return out;
    }

    public synchronized void close() throws SQLException { db.close(); }
}