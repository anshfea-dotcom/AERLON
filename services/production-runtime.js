"use strict";
let installed = false;
function disableDebug() {
  if (process.env.RENDER || process.env.NODE_ENV === "production") {
    process.env.DEBUG = "";
    process.env.NODE_DEBUG = "";
    process.env.DOTENV_CONFIG_DEBUG = "false";
    process.env.DOTENV_CONFIG_QUIET = "true";
  }
}
function install() {
  disableDebug();
  if (installed) return;
  installed = true;
  process.on("uncaughtException", () => {
    console.error("Fatal uncaught exception; restarting service.");
    process.exit(1);
  });
  process.on("unhandledRejection", () => {
    console.error("Fatal unhandled promise rejection; restarting service.");
    process.exit(1);
  });
}
module.exports = { install, disableDebug };
