// Rebuilds public/ from src/. Run: node build.mjs
import fs from "node:fs";
const app = fs.readFileSync(new URL("./src/galley-draft.html", import.meta.url), "utf8");
const head = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>[hidden]{display:none!important}body{margin:0}</style>
<script>
window.GALLEY_NETLIFY = true;
(function () {
  var u = null, g = null;
  try { u = localStorage.getItem("gd-user"); g = localStorage.getItem("gd-guest"); } catch (e) {}
  if (!u && g !== "1" && !/[?&]view=/.test(location.search)) location.replace("/login.html");
})();
</script>
</head>
<body>
`;
fs.mkdirSync(new URL("./public/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("./public/index.html", import.meta.url), head + app + "\n</body>\n</html>\n");
fs.copyFileSync(new URL("./src/login.html", import.meta.url), new URL("./public/login.html", import.meta.url));
console.log("Built public/index.html and public/login.html");
