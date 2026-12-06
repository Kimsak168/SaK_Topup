/* eslint @typescript-eslint/no-require-imports: off */
const server = require("./default.js");
if (!server.listening) server.listen(Number(process.env.PORT || 4500), "127.0.0.1");
