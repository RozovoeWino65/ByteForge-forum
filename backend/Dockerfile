# ---- Стадия сборки: собираем исполняемый JAR через Maven ----
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app

# Сначала только метаданные зависимостей — слой кешируется между сборками.
COPY pom.xml .
RUN mvn -q -B -DskipTests dependency:go-offline

# Затем исходники и сборка (тесты прогоняются отдельно, не в образе).
COPY src ./src
RUN mvn -q -B -DskipTests package

# ---- Стадия запуска: только JRE и готовый JAR ----
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/target/byteforge.jar app.jar

# Слушаем все интерфейсы, чтобы контейнер был доступен из сети compose.
ENV BYTEFORGE_HOST=0.0.0.0 \
    BYTEFORGE_PORT=3000 \
    BYTEFORGE_DB_URL=jdbc:h2:mem:byteforge

EXPOSE 3000
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
