// src/skills/skillManager.d.ts
// Khai báo kiểu cho module JavaScript skillManager (khớp exports trong skillManager.js)

export type SkillHandler = (
  payload: Record<string, any>,
  env: any,
  ctx?: any,
) => Promise<any> | any;

export interface SkillCallResult {
  ok: boolean;
  data?: any;
  error?: string;
}

export function registerSkill(name: string, handler: SkillHandler): boolean;

export function autoLoadSkills(skillsDirUrl: string): Promise<void>;

export function handleSkillRoute(request: Request, env: any, ctx?: any): Promise<Response | null>;

export function runScheduledSkills(
  event: { cron: string; settings?: any } | null | undefined,
  env: any,
  ctx?: any,
  settings?: any,
): Promise<void>;

export function callSkill(
  name: string,
  payload: Record<string, any>,
  env: any,
  ctx?: any,
): Promise<SkillCallResult>;

export function handleImageProxy(request: Request, env?: any): Promise<Response>;

export function extractFirstImage(html: string, baseUrl: string): string;

export const b2bWholesaleOpsHandler: SkillHandler | undefined;
export const competitorNewsMonitorHandler: SkillHandler | undefined;
