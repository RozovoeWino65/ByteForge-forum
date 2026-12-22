package ru.byteforge;

import com.google.gson.*;
import com.sun.net.httpserver.*;
import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.Map;

final class Api implements HttpHandler {
    private static final Gson JSON = new GsonBuilder().setStrictness(Strictness.STRICT).serializeNulls().create();
    private final Store store;
    Api(Store store) { this.store = store; }

    public void handle(HttpExchange x) throws IOException {
        try {
            String origin = x.getRequestHeaders().getFirst("Origin");
            if (origin != null) {
                if (!"http://localhost:4173".equals(origin) && !"http://127.0.0.1:4173".equals(origin))
                    throw new ApiError(403, "Запрос с этого сайта не разрешён");
                x.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
                x.getResponseHeaders().set("Vary", "Origin");
            }
            if (x.getRequestMethod().equals("OPTIONS")) {
                x.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
                x.getResponseHeaders().set("Access-Control-Allow-Headers", "Authorization, Content-Type");
                x.sendResponseHeaders(204, -1);
                return;
            }
            route(x);
        } catch (ApiError e) { send(x, e.status, Map.of("message", e.getMessage())); }
        catch (SQLException e) {
            System.err.println("Ошибка БД. SQLState: " + e.getSQLState());
            send(x, 500, Map.of("message", "Ошибка базы данных"));
        } finally { x.close(); }
    }

    private void route(HttpExchange x) throws IOException, SQLException {
        String method = x.getRequestMethod(), path = x.getRequestURI().getPath();
        switch (path) {
            case "/api/auth/login": {
                require(method, "POST");
                JsonObject auth = body(x);
                String email = field(auth, "email", "Введите e-mail").toLowerCase();
                String password = field(auth, "password", "Введите пароль");
                if (!email.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$"))
                    throw new ApiError(422, "Введите корректный e-mail");
                if (password.isEmpty()) throw new ApiError(422, "Введите пароль");
                send(x, 200, store.login(email, password));
                return;
            }
            case "/api/auth/register": {
                require(method, "POST");
                JsonObject auth = body(x);
                String username = field(auth, "username", "Введите никнейм");
                String email = field(auth, "email", "Введите e-mail").toLowerCase();
                String password = field(auth, "password", "Введите пароль");
                String confirm = field(auth, "confirm", "Повторите пароль");
                if (!username.matches("^[A-Za-z0-9_]{3,20}$"))
                    throw new ApiError(422, "Никнейм: от 3 до 20 символов, только латинские буквы, цифры и «_»");
                if (!email.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$"))
                    throw new ApiError(422, "Введите корректный e-mail");
                if (password.length() < 6 || password.length() > 128)
                    throw new ApiError(422, "Пароль должен содержать от 6 до 128 символов");
                if (!confirm.equals(password)) throw new ApiError(422, "Пароли не совпадают");
                send(x, 201, store.register(username, email, password));
                return;
            }
            case "/api/categories":
                require(method, "GET"); send(x, 200, store.categories()); return;
            case "/api/posts":
                if (method.equals("GET")) { send(x, 200, store.posts(categoryFilter(x), communityFilter(x), sortParam(x), viewer(x))); return; }
                require(method, "POST");
                String authorId = authorize(x);
                JsonObject post = body(x);
                String title = field(post, "title", "Введите заголовок").replaceAll("(?U)\\s+", " ");
                String text = field(post, "body", "Напишите текст поста");
                if (title.length() < 3 || title.length() > 140) throw new ApiError(422, "Длина заголовка — от 3 до 140 символов");
                if (text.isEmpty() || text.length() > 3000) throw new ApiError(422, "Длина текста — от 1 до 3000 символов");
                String communityId = optionalField(post, "communityId");
                send(x, 201, store.create(title, text, field(post, "categoryId", "Выберите категорию"), communityId, authorId)); return;
            case "/api/communities": {
                if (method.equals("GET")) { send(x, 200, store.communities(viewer(x))); return; }
                require(method, "POST"); String creator = authorize(x); JsonObject community = body(x);
                String name = field(community, "name", "Введите название сообщества"), description = field(community, "description", "Введите описание");
                if (name.length() < 2 || name.length() > 60) throw new ApiError(422, "Название сообщества: от 2 до 60 символов");
                if (description.isEmpty() || description.length() > 500) throw new ApiError(422, "Описание — от 1 до 500 символов");
                send(x, 201, store.createCommunity(name, description, creator)); return;
            }
            case "/api/profile":
                require(method, "GET"); send(x, 200, store.profile(authorize(x))); return;
            default:
                if (path.matches("/api/posts/[^/]+/comments")) {
                    String postId = path.substring(11, path.length() - 9);
                    if (method.equals("GET")) { send(x, 200, store.comments(postId)); return; }
                    require(method, "POST"); String user = authorize(x); String commentText = field(body(x), "body", "Введите текст комментария");
                    if (commentText.isEmpty() || commentText.length() > 2000) throw new ApiError(422, "Длина комментария — от 1 до 2000 символов");
                    send(x, 201, store.addComment(postId, commentText, user)); return;
                }
                if (path.matches("/api/comments/[^/]+")) { require(method, "DELETE"); send(x, 200, store.deleteComment(path.substring(14), authorize(x))); return; }
                if (path.matches("/api/posts/[^/]+/vote")) {
                    require(method, "POST");
                    String voter = authorize(x);
                    JsonObject vote = body(x);
                    JsonElement value = vote.get("value");
                    if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber())
                        throw new ApiError(422, "Укажите голос: 1 (за), -1 (против) или 0 (убрать)");
                    send(x, 200, store.vote(path.substring(11, path.length() - 5), value.getAsInt(), voter)); return;
                }
                if (path.matches("/api/communities/[^/]+/join")) { require(method, "POST"); send(x, 200, store.joinCommunity(path.substring(17, path.length() - 5), authorize(x))); return; }
                if (path.matches("/api/communities/[^/]+/leave")) { require(method, "POST"); send(x, 200, store.leaveCommunity(path.substring(17, path.length() - 6), authorize(x))); return; }
                if (path.matches("/api/communities/[^/]+")) { require(method, "GET"); send(x, 200, store.community(path.substring(17), viewer(x))); return; }
                if (path.matches("/api/posts/[^/]+")) { require(method, "DELETE"); send(x, 200, store.delete(path.substring(11), authorize(x))); return; }
                throw new ApiError(404, "Адрес не найден");
        }
    }

    private String authorize(HttpExchange x) throws SQLException {
        return store.authenticate(x.getRequestHeaders().getFirst("Authorization"));
    }

    /** id зрителя для необязательного показа «моего голоса» (может быть null). */
    private String viewer(HttpExchange x) throws SQLException {
        return store.optionalUser(x.getRequestHeaders().getFirst("Authorization"));
    }

    private static void require(String actual, String expected) {
        if (!actual.equals(expected)) throw new ApiError(405, "Метод не поддерживается");
    }

    private static String queryParam(HttpExchange x, String name) {
        String raw = x.getRequestURI().getRawQuery();
        if (raw != null) for (String item : raw.split("&")) {
            String[] pair = item.split("=", 2);
            if (URLDecoder.decode(pair[0], StandardCharsets.UTF_8).equals(name))
                return pair.length == 2 ? URLDecoder.decode(pair[1], StandardCharsets.UTF_8) : "";
        }
        return null;
    }

    private static String categoryFilter(HttpExchange x) { return queryParam(x, "categoryId"); }
    private static String communityFilter(HttpExchange x) { return queryParam(x, "communityId"); }
    private static String sortParam(HttpExchange x) { return queryParam(x, "sort"); }

    private static JsonObject body(HttpExchange x) throws IOException {
        String type = x.getRequestHeaders().getFirst("Content-Type");
        if (type == null || !type.split(";", 2)[0].trim().equalsIgnoreCase("application/json"))
            throw new ApiError(415, "Требуется Content-Type: application/json");
        byte[] bytes = x.getRequestBody().readNBytes(32769);
        if (bytes.length > 32768) throw new ApiError(413, "Слишком большой запрос");
        try {
            JsonObject obj = JSON.fromJson(new String(bytes, StandardCharsets.UTF_8), JsonObject.class);
            if (obj != null) return obj;
        } catch (JsonParseException ignored) { /* common error response below */ }
        throw new ApiError(400, "Ожидается объект JSON");
    }

    private static String field(JsonObject obj, String key, String message) {
        JsonElement value = obj.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) throw new ApiError(422, message);
        return value.getAsString().replaceAll("^[\\s\\p{Z}\\uFEFF]+|[\\s\\p{Z}\\uFEFF]+$", "");
    }

    /** Необязательное строковое поле: null, если не передано или пусто. */
    private static String optionalField(JsonObject obj, String key) {
        JsonElement value = obj.get(key);
        if (value == null || value.isJsonNull() || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) return null;
        String text = value.getAsString().trim();
        return text.isEmpty() ? null : text;
    }

    private static void send(HttpExchange x, int status, Object payload) throws IOException {
        byte[] bytes = JSON.toJson(payload).getBytes(StandardCharsets.UTF_8);
        x.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        x.getResponseHeaders().set("Cache-Control", "no-store");
        x.sendResponseHeaders(status, bytes.length);
        x.getResponseBody().write(bytes);
    }
}
