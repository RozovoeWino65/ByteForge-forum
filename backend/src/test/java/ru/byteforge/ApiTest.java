package ru.byteforge;

import com.google.gson.*;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.net.URI;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class ApiTest {
    @TempDir Path dir;
    Store store;
    HttpServer server;
    String base;
    static { System.setProperty("sun.net.http.allowRestrictedHeaders", "true"); }
    final Gson json = new Gson();
    final Map<String, String> tokens = new HashMap<>();
    @BeforeEach void start() throws Exception {
        store = new Store("jdbc:h2:file:" + dir.resolve("forum")); server = Main.server(store, 0);
        base = "http://127.0.0.1:" + server.getAddress().getPort() + "/api";
    }
    @AfterEach void stop() throws Exception {
        server.stop(0);
        store.close();
    }

    JsonElement call(String method, String path, String token, Object body, int status) throws Exception {
        var req = (HttpURLConnection) URI.create(base + path).toURL().openConnection();
        req.setRequestMethod(method); req.setRequestProperty("Origin", "http://localhost:4173");
        if (token != null) req.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            req.setRequestProperty("Content-Type", "application/json"); req.setDoOutput(true);
            try (var stream = req.getOutputStream()) { stream.write(json.toJson(body).getBytes(StandardCharsets.UTF_8)); }
        }
        int code = req.getResponseCode(); String text;
        try (var stream = code >= 400 ? req.getErrorStream() : req.getInputStream()) {
            text = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
        assertEquals(status, code, text);
        assertEquals("http://localhost:4173", req.getHeaderField("Access-Control-Allow-Origin"));
        JsonElement data = JsonParser.parseString(text);
        if (status >= 400) assertTrue(data.getAsJsonObject().get("message").getAsString().matches(".*[А-Яа-я].*"));
        return data;
    }

    /** Регистрирует пользователя (ник → nick@example.com) и возвращает токен; кэширует по нику. */
    String token(String nick) throws Exception {
        if (tokens.containsKey(nick.toLowerCase(Locale.ROOT))) return tokens.get(nick.toLowerCase(Locale.ROOT));
        JsonObject body = new JsonObject();
        body.addProperty("username", nick); body.addProperty("email", nick.toLowerCase(Locale.ROOT) + "@example.com");
        body.addProperty("password", "secret123"); body.addProperty("confirm", "secret123");
        String t = call("POST", "/auth/register", null, body, 201).getAsJsonObject().get("token").getAsString();
        tokens.put(nick.toLowerCase(Locale.ROOT), t);
        return t;
    }
    JsonObject post(String token, String category) throws Exception {
        return call("POST", "/posts", token, Map.of("title", "Проверка", "body", "раз\nдва", "categoryId", category,
                "author", "Подмена", "authorId", "u_000"), 201).getAsJsonObject();
    }
    long techCount() throws Exception {
        var cats = call("GET", "/categories", null, null, 200).getAsJsonArray(); assertEquals(5, cats.size());
        for (var item : cats) if (item.getAsJsonObject().get("id").getAsString().equals("tech")) return item.getAsJsonObject().get("postCount").getAsLong();
        throw new AssertionError("Нет tech");
    }

    @Test void registerAndLogin() throws Exception {
        JsonObject reg = new JsonObject();
        reg.addProperty("username", "Bogdan"); reg.addProperty("email", "Bogdan@Example.com");
        reg.addProperty("password", "secret123"); reg.addProperty("confirm", "secret123");
        var created = call("POST", "/auth/register", null, reg, 201).getAsJsonObject();
        var user = created.getAsJsonObject("user");
        assertEquals("Bogdan", user.get("username").getAsString());
        assertEquals("bogdan@example.com", user.get("email").getAsString()); // сервер нормализует в нижний регистр
        assertNotNull(created.get("token").getAsString());
        assertFalse(user.has("passwordHash"));

        // Вход по e-mail (в другом регистре) + пароль
        var ok = call("POST", "/auth/login", null, Map.of("email", "BOGDAN@example.com", "password", "secret123"), 200).getAsJsonObject();
        assertEquals(user.get("id"), ok.getAsJsonObject("user").get("id"));

        // Неверный пароль и неизвестная почта — одинаковый generic-ответ
        call("POST", "/auth/login", null, Map.of("email", "bogdan@example.com", "password", "wrong"), 401);
        call("POST", "/auth/login", null, Map.of("email", "nobody@example.com", "password", "whatever"), 401);
        // токен из регистрации работает
        call("GET", "/profile", created.get("token").getAsString(), null, 200);
    }

    @Test void registerValidation() throws Exception {
        String[][] bad = {
            {"ab", "a@example.com", "secret123", "secret123"},         // короткий ник
            {"bad name", "a@example.com", "secret123", "secret123"},   // пробел в нике
            {"Good_1", "not-an-email", "secret123", "secret123"},      // плохая почта
            {"Good_1", "a@example.com", "12345", "12345"},             // короткий пароль
            {"Good_1", "a@example.com", "secret123", "secret124"},     // пароли не совпадают
        };
        for (String[] row : bad) {
            JsonObject body = new JsonObject();
            body.addProperty("username", row[0]); body.addProperty("email", row[1]);
            body.addProperty("password", row[2]); body.addProperty("confirm", row[3]);
            call("POST", "/auth/register", null, body, 422);
        }
        // дубль ника и дубль почты
        JsonObject a = new JsonObject();
        a.addProperty("username", "Taken"); a.addProperty("email", "t1@example.com");
        a.addProperty("password", "secret123"); a.addProperty("confirm", "secret123");
        call("POST", "/auth/register", null, a, 201);
        JsonObject dupName = new JsonObject();
        dupName.addProperty("username", "taken"); dupName.addProperty("email", "t2@example.com");
        dupName.addProperty("password", "secret123"); dupName.addProperty("confirm", "secret123");
        call("POST", "/auth/register", null, dupName, 409);
        JsonObject dupMail = new JsonObject();
        dupMail.addProperty("username", "Other"); dupMail.addProperty("email", "T1@example.com");
        dupMail.addProperty("password", "secret123"); dupMail.addProperty("confirm", "secret123");
        call("POST", "/auth/register", null, dupMail, 409);
    }

    @Test void legacyNicknameAccountCanBeClaimed() throws Exception {
        // «Старый» аккаунт эпохи входа по никнейму: есть ник и пост, но нет e-mail/пароля.
        String legacyId = "u_legacy_1";
        try (var conn = java.sql.DriverManager.getConnection("jdbc:h2:file:" + dir.resolve("forum"), "sa", "");
             var ins = conn.prepareStatement("INSERT INTO users(id, username) VALUES (?, ?)")) {
            ins.setString(1, legacyId); ins.setString(2, "Legacy"); ins.executeUpdate();
            try (var p = conn.prepareStatement("INSERT INTO posts(title, body, category_id, author_id) VALUES (?,?,?,?)")) {
                p.setString(1, "Старый пост"); p.setString(2, "до миграции"); p.setString(3, "tech"); p.setString(4, legacyId);
                p.executeUpdate();
            }
        }
        // Другой пользователь не может «занять» этот ник, пока он не «легаси» — тут он легаси, поэтому можно.
        JsonObject claim = new JsonObject();
        claim.addProperty("username", "Legacy"); claim.addProperty("email", "legacy@example.com");
        claim.addProperty("password", "secret123"); claim.addProperty("confirm", "secret123");
        var created = call("POST", "/auth/register", null, claim, 201).getAsJsonObject();
        // id сохранён — пост по-прежнему принадлежит этому аккаунту
        assertEquals(legacyId, created.getAsJsonObject("user").get("id").getAsString());
        assertEquals(1, techCount());
        // теперь у аккаунта есть пароль — вход по почте работает
        call("POST", "/auth/login", null, Map.of("email", "legacy@example.com", "password", "secret123"), 200);
        // повторно «занять» уже нельзя
        JsonObject again = new JsonObject();
        again.addProperty("username", "Legacy"); again.addProperty("email", "other@example.com");
        again.addProperty("password", "secret123"); again.addProperty("confirm", "secret123");
        call("POST", "/auth/register", null, again, 409);
    }

    @Test void lifecycle() throws Exception {
        String token = token("Bogdan"); var user = call("GET","/profile",token,null,200).getAsJsonObject().getAsJsonObject("user");
        assertEquals(0, techCount());

        var first = post(token, "tech"); String path = "/posts/" + first.get("id").getAsString();
        assertTrue(first.keySet().containsAll(Set.of("id","title","body","categoryId","authorId","author","createdAt","score","upvotes","downvotes","myVote","commentCount","communityId","communityName")));
        assertEquals(user.get("id"), first.get("authorId")); assertEquals("Bogdan", first.get("author").getAsString());
        assertEquals("раз\nдва", first.get("body").getAsString()); Instant.parse(first.get("createdAt").getAsString());
        assertEquals(0, first.get("score").getAsInt());

        var second = post(token, "general"); assertEquals(1, techCount());
        assertEquals(second, call("GET", "/posts", null, null, 200).getAsJsonArray().get(0));

        var filtered = call("GET", "/posts?categoryId=tech", null, null, 200).getAsJsonArray();
        assertEquals(1, filtered.size()); assertEquals(first, filtered.get(0));
        call("DELETE", path, token("Artem"), null, 403);

        var deleted = call("DELETE", path, token, null, 200).getAsJsonObject();
        assertTrue(deleted.get("ok").getAsBoolean()); assertEquals(first.get("id"), deleted.get("id"));
        call("DELETE", path, token, null, 404); assertEquals(0, techCount());
    }

    @Test void invalidRequests() throws Exception {
        call("POST", "/auth/login", null, Map.of("email", "bad"), 422);
        call("POST", "/posts", null, Map.of(), 401); call("DELETE", "/posts/p_1", "garbage", null, 401);
        String token = token("good_1");
        for (var p : List.of(Map.of("title","ab","body","x","categoryId","tech"), Map.of("title","x".repeat(141),"body","x","categoryId","tech"),
                Map.of("title","abc","body"," ","categoryId","tech"),Map.of("title","abc","body","x".repeat(3001),"categoryId","tech"),
                Map.of("title","abc","body","x","categoryId","missing"),Map.of("title",123,"body","x","categoryId","tech"))) call("POST", "/posts",token,p,422);
        call("POST", "/posts", token, Map.of("title","abc","body","x","categoryId","tech","communityId","g_9999"), 422);
    }

    @Test void commentsLikesAndCommunities() throws Exception {
        String owner=token("Owner"); JsonObject post=post(owner,"tech"); String postId=post.get("id").getAsString();
        JsonObject comment=call("POST","/posts/"+postId+"/comments",owner,Map.of("body","Отличный пост"),201).getAsJsonObject();
        assertEquals(1,call("GET","/posts/"+postId+"/comments",null,null,200).getAsJsonArray().size());
        call("DELETE","/comments/"+comment.get("id").getAsString(),token("Other"),null,403);
        call("DELETE","/comments/"+comment.get("id").getAsString(),owner,null,200);
        JsonObject community = call("POST","/communities",owner,Map.of("name","Java","description","Разработка"),201).getAsJsonObject();
        assertEquals(1,call("GET","/communities",null,null,200).getAsJsonArray().size());
        assertTrue(community.get("isMember").getAsBoolean());
        assertEquals(1, community.get("memberCount").getAsInt());
    }

    @Test void votingSwitchesAndRemoves() throws Exception {
        String owner = token("Voter1"); JsonObject post = post(owner, "tech"); String id = post.get("id").getAsString();
        JsonObject up = call("POST","/posts/"+id+"/vote",owner,Map.of("value",1),200).getAsJsonObject();
        assertEquals(1, up.get("score").getAsInt()); assertEquals(1, up.get("myVote").getAsInt());
        JsonObject again = call("POST","/posts/"+id+"/vote",owner,Map.of("value",1),200).getAsJsonObject();
        assertEquals(0, again.get("score").getAsInt()); assertEquals(0, again.get("myVote").getAsInt());
        call("POST","/posts/"+id+"/vote",owner,Map.of("value",1),200);
        JsonObject down = call("POST","/posts/"+id+"/vote",owner,Map.of("value",-1),200).getAsJsonObject();
        assertEquals(-1, down.get("score").getAsInt()); assertEquals(-1, down.get("myVote").getAsInt());
        String other = token("Voter2");
        JsonObject mixed = call("POST","/posts/"+id+"/vote",other,Map.of("value",1),200).getAsJsonObject();
        assertEquals(0, mixed.get("score").getAsInt());
        call("POST","/posts/"+id+"/vote",null,Map.of("value",1),401);
        var feed = call("GET","/posts",other,null,200).getAsJsonArray();
        assertEquals(1, feed.get(0).getAsJsonObject().get("myVote").getAsInt());
    }

    @Test void communityMembershipAndPosts() throws Exception {
        String creator = token("Creator");
        JsonObject community = call("POST","/communities",creator,Map.of("name","JVM","description","Java"),201).getAsJsonObject();
        String cid = community.get("id").getAsString();
        JsonObject p = call("POST","/posts",creator,Map.of("title","В сообществе","body","текст","categoryId","tech","communityId",cid),201).getAsJsonObject();
        assertEquals(cid, p.get("communityId").getAsString());
        assertEquals("JVM", p.get("communityName").getAsString());
        var posts = call("GET","/posts?communityId="+cid,null,null,200).getAsJsonArray();
        assertEquals(1, posts.size());
        String member = token("Member");
        JsonObject joined = call("POST","/communities/"+cid+"/join",member,null,200).getAsJsonObject();
        assertTrue(joined.get("isMember").getAsBoolean()); assertEquals(2, joined.get("memberCount").getAsInt());
        JsonObject left = call("POST","/communities/"+cid+"/leave",member,null,200).getAsJsonObject();
        assertFalse(left.get("isMember").getAsBoolean()); assertEquals(1, left.get("memberCount").getAsInt());
        JsonObject single = call("GET","/communities/"+cid,member,null,200).getAsJsonObject();
        assertEquals("JVM", single.get("name").getAsString());
    }

    @Test void profileAggregates() throws Exception {
        String me = token("Profile1"); post(me, "tech");
        JsonObject p = post(me, "games");
        call("POST","/posts/"+p.get("id").getAsString()+"/comments",me,Map.of("body","мой комментарий"),201);
        JsonObject profile = call("GET","/profile",me,null,200).getAsJsonObject();
        assertEquals(2, profile.get("postCount").getAsInt());
        assertEquals(1, profile.get("commentCount").getAsInt());
        assertEquals("Profile1", profile.getAsJsonObject("user").get("username").getAsString());
        assertNotNull(profile.getAsJsonObject("user").get("email"));
        assertNotNull(profile.getAsJsonObject("user").get("createdAt"));
        assertEquals(2, profile.getAsJsonArray("posts").size());
        call("GET","/profile",null,null,401);
    }

    @Test void deletingPostCascadesCommentsAndVotes() throws Exception {
        String owner = token("Cascade"); JsonObject p = post(owner, "tech"); String id = p.get("id").getAsString();
        call("POST","/posts/"+id+"/comments",owner,Map.of("body","коммент"),201);
        call("POST","/posts/"+id+"/vote",owner,Map.of("value",1),200);
        call("DELETE","/posts/"+id,owner,null,200);
        call("GET","/posts/"+id+"/comments",null,null,404);
        assertEquals(0, techCount());
    }

    @Test void preflight() throws Exception {
        var req = (HttpURLConnection) URI.create(base + "/posts/p_1").toURL().openConnection();
        req.setRequestProperty("Origin", "http://localhost:4173"); req.setRequestMethod("OPTIONS");
        req.setRequestProperty("Access-Control-Request-Method", "DELETE");
        req.setRequestProperty("Access-Control-Request-Headers", "authorization,content-type");
        assertEquals(204, req.getResponseCode());
        assertTrue(req.getHeaderField("Access-Control-Allow-Methods").contains("DELETE"));
        String headers = req.getHeaderField("Access-Control-Allow-Headers");
        req.disconnect();
        assertTrue(headers.contains("Authorization") && headers.contains("Content-Type"));
    }

    @Test void persistsRestart() throws Exception {
        String t = token("Author"); JsonObject p = post(t, "tech"); stop(); start();
        assertEquals(1, techCount()); call("DELETE", "/posts/" + p.get("id").getAsString(), t, null, 200);
        // e-mail/пароль сохраняются: можно войти после рестарта
        call("POST", "/auth/login", null, Map.of("email", "author@example.com", "password", "secret123"), 200);
    }
}
