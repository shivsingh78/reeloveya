/** What a person or an AI app may ask of a movement. Shared by the operations and by the rules for stored plans. */
import { z } from "zod";

/** The handles may go beyond the ends, but time never runs backwards. */
export const easeSchema = z.union([z.enum(["linear", "smooth", "in", "out", "inOut", "overshoot"]), z.tuple([z.number().min(0).max(1), z.number().min(-3).max(4), z.number().min(0).max(1), z.number().min(-3).max(4)])]);
export const revealSchema = z.strictObject({ kind: z.enum(["fade", "pop", "rise", "focus", "left", "right", "top", "bottom", "wipe", "wipeUp", "iris"]), seconds: z.number().min(0.1).max(3), ease: easeSchema.optional() });
export const moveSchema = z.strictObject({ at: z.number().min(0).max(600), x: z.number().min(0).max(1), y: z.number().min(0).max(1), scale: z.number().min(0.1).max(5), rotation: z.number().min(-1080).max(1080).optional(), opacity: z.number().min(0).max(1).optional(), ease: easeSchema.optional() });
/** The words and figures of a motion graphic. */
export const fieldsSchema = z.strictObject({ title: z.string().min(1).max(90).optional(), subtitle: z.string().min(1).max(90).optional(), value: z.number().min(-1e9).max(1e9).optional(), of: z.number().min(0.001).max(1e9).optional(), unit: z.string().max(8).optional(), items: z.array(z.strictObject({ text: z.string().min(1).max(60), value: z.number().min(0).max(1e9).optional() })).max(5).optional() });
/** How a motion graphic moves. */
export const motionStyleSchema = z.strictObject({ speed: z.number().min(0.5).max(2).optional(), intensity: z.number().min(0).max(2).optional(), spring: z.boolean().optional(), exit: z.boolean().optional() });
