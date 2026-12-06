import { z } from "zod";

export const RunnerId = z.string().min(1).brand<"RunnerId">();
export type RunnerId = z.infer<typeof RunnerId>;
