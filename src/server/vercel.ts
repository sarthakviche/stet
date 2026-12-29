import { modelFromEnv } from "../agents/model.ts";
import { createApp } from "./app.ts";
import { forNode } from "./http.ts";

const secret = process.env.STET_SECRET;
if (!secret) throw new Error("STET_SECRET is not set.");

export default forNode(createApp({ secret, model: modelFromEnv(process.env) }));
