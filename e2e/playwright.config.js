const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  timeout: 20_000,
  fullyParallel: true,
  use: {
    baseURL: process.env.BASE_URL || "http://localhost:4000",
    channel: "chrome",
  },
});
