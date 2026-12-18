// src/skills/skillManager.d.ts
// Khai báo kiểu cho module JavaScript skillManager (tránh lỗi tsc 2307)

import type { ExecutionContext } from "@cloudflare/workers-types";
import type { Env } from "../../worker-configuration.d.ts";

export function registerSkill(name: string, handler: (payload: any, env: Env, ctx: ExecutionContext) => any): boolean;

export async function autoLoadSkills(skillsDirUrl: string): Promise<void>;

export async function handleSkillRoute(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null>;

export async function runScheduledSkills(event: { cron: string }, env: Env, ctx: ExecutionContext): Promise<void>;
