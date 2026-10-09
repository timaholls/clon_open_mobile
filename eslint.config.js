// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    rules: {
      // Загрузка данных при открытии экрана (setLoading/setState в эффекте) — осознанный паттерн,
      // правило React Compiler тут шумит; оставлено предупреждением.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
]);
