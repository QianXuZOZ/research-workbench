import { z } from "zod";
import { recordTypes } from "@/lib/records";
import { optionalDateSchema } from "@/lib/utils";

export const taskEntityTypes = [...recordTypes, "topics", "steps"] as const;
export type TaskEntityType = (typeof taskEntityTypes)[number];

export const taskSchema = z.object({
  title: z.string().trim().min(1, "请输入任务名称").max(300),
  kind: z.enum(["task", "milestone"]).default("task"),
  status: z.enum(["todo", "doing", "done", "blocked"]).default("todo"),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  dueAt: optionalDateSchema,
  startAt: optionalDateSchema,
  progress: z.coerce.number().int().min(0).max(100).default(0),
  entityType: z.enum(taskEntityTypes).nullable().optional(),
  entityId: z.string().uuid().nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
}).refine((value) => !value.entityId || Boolean(value.entityType), {
  message: "关联记录 ID 必须配合关联类型使用",
  path: ["entityType"],
});
