"use strict";
// The server agent is loaded first, before anything else the server requires.
require("newrelic");
const http = require("node:http");

http.createServer((req, res) => res.end("ok")).listen(3000);
