import { log } from "@cheruvian/stampy";

const port = 3000;
log.info("server listening", { port });
log.warn("this call site is also statically mapped");
console.log("plain console calls can be intercepted too");
