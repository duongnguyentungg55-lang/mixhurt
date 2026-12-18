// src/skills/skillManager.js
// Cầu nối duy nhất để nhúng skill vào Worker mixhurtwolka.shop.
// KHÔNG ảnh hưởng giao diện, giỏ hàng, hay trang Admin.
// Mọi lỗi ở skill được cô lập trong try/catch.

const SKILL_REGISTRY = new Map();

// ---------------------------------------------------------------------------
// Đăng ký skill (cốt lõi + tự động nạp từ thư mục skills/)
// ---------------------------------------------------------------------------

export function registerSkill(name, handler) {
  if (SKILL_REGISTRY.has(name)) {
    console.warn(`[Skill Manager] Skill '${name}' đã tồn tại, bỏ qua đăng ký trùng.`);
    return false;
  }
  SKILL_REGISTRY.set(name, handler);
  console.log(`[Skill Manager] Đã đăng ký skill: ${name}`);
  return true;
}

// Skill 1: Vận hành B2B (chuẩn hóa mô tả, ẩn giá/VAT, giữ CTA hỏi giá sỉ)
registerSkill('b2b-wholesale-ops', async (payload, env, ctx) => {
  return {
    skill: 'b2b-wholesale-ops',
    status: 'active',
    rules: {
      hidePublicPrice: true,
      hideVat: true,
      cta: 'Zapytaj o cenę hurtową',
      channels: ['WhatsApp', 'Messenger']
    },
    processedAt: new Date().toISOString(),
    input: payload || null
  };
});

// Skill 2: Theo dõi nguồn hàng & sản phẩm bán chạy Wólka Kosowska
registerSkill('competitor-news-monitor', async (payload, env, ctx) => {
  return {
    skill: 'competitor-news-monitor',
    status: 'active',
    checkedAt: new Date().toISOString(),
    source: (payload && payload.source) || 'daily-scan'
  };
});

// Tự động nạp mọi skill module trong thư mục skills/ (trừ chính file này)
export async function autoLoadSkills(skillsDirUrl) {
  try {
    const mod = await import(skillsDirUrl + 'index.js');
    if (mod && typeof mod.registerAll === 'function') {
      await mod.registerAll(registerSkill);
    }
  } catch (err) {
    // Không có skills/index.js — bỏ qua, không làm sập Worker
    console.log('[Skill Manager] Không tìm thấy skills/index.js, chỉ dùng skill cốt lõi.');
  }
}

// ---------------------------------------------------------------------------
// Bộ định tuyến an toàn: CHỈ xử lý đường dẫn /api/skills/*
// ---------------------------------------------------------------------------

export async function handleSkillRoute(request, env, ctx) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/skills/')) {
    return null; // Trả về null để web chính xử lý như bình thường
  }

  // Kiểm tra sức khỏe: GET /api/skills/health
  if (url.pathname === '/api/skills/health') {
    return Response.json({
      ok: true,
      loadedSkills: Array.from(SKILL_REGISTRY.keys()),
      timestamp: new Date().toISOString()
    });
  }

  const skillName = url.pathname.replace('/api/skills/', '').replace(/\/+$/, '');
  const handler = SKILL_REGISTRY.get(skillName);

  if (!handler) {
    return Response.json(
      { ok: false, error: `Skill '${skillName}' chưa được đăng ký` },
      { status: 404 }
    );
  }

  try {
    const payload = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const result = await handler(payload, env, ctx);
    return Response.json({ ok: true, data: result });
  } catch (err) {
    // Cô lập lỗi: tuyệt đối không làm crash Worker
    console.error(`[Skill Error] ${skillName}:`, err);
    return Response.json(
      { ok: false, skill: skillName, fallback: true, message: err?.message || 'Skill execution failed' },
      { status: 200 }
    );
  }
}

// ---------------------------------------------------------------------------
// Chạy tự động theo lịch Cron của Cloudflare (hàng ngày cập nhật hàng hot)
// ---------------------------------------------------------------------------

export async function runScheduledSkills(event, env, ctx) {
  for (const [name, handler] of SKILL_REGISTRY.entries()) {
    try {
      await handler({ trigger: 'cron', cron: event ? event.cron : 'manual' }, env, ctx);
    } catch (err) {
      console.error(`[Cron Skill Error] ${name}:`, err);
    }
  }
}
