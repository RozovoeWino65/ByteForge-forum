package ru.byteforge;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;

public final class Main {
    /**
     * Совместимая перегрузка для тестов: слушает loopback на заданном порту.
     * Тесты используют порт 0 (свободный) и обращаются через 127.0.0.1.
     */
    static HttpServer server(Store store, int port) throws Exception {
        return server(store, "127.0.0.1", port);
    }

    /** Запускает HTTP-сервер на явном хосте и порту. */
    static HttpServer server(Store store, String host, int port) throws Exception {
        HttpServer http = HttpServer.create(new InetSocketAddress(host, port), 0);
        http.createContext("/", new Api(store));
        http.start();
        return http;
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    public static void main(String[] args) throws Exception {
        // В Docker сервер должен слушать 0.0.0.0, чтобы быть доступным из других
        // контейнеров (nginx). Локально по умолчанию остаётся 127.0.0.1.
        String host = env("BYTEFORGE_HOST", "127.0.0.1");
        int port = Integer.parseInt(env("BYTEFORGE_PORT", "3000"));
        // По умолчанию — файловая БД как раньше; в Docker задаётся
        // jdbc:h2:mem:byteforge через переменную окружения.
        String dbUrl = env("BYTEFORGE_DB_URL", "jdbc:h2:file:./data/byteforge");

        Store store = new Store(dbUrl);
        HttpServer server = server(store, host, port);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.stop(0);
            try { store.close(); } catch (Exception e) { e.printStackTrace(); }
        }));
        System.out.println("ByteForge API: http://" + host + ":" + port + "/api/categories");
    }
}
