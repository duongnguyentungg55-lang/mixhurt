/**
 * Mix Hurt Wolka — Production Playwright Stealth Scraper
 * Bypasses Cloudflare / Akamai WAF using stealth arguments, persistent context,
 * human-like delays, and randomized scrolling.
 */

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const REPORTS_DIR = path.resolve(process.cwd(), "reports");
if (!fs.existsSync(REPORTS_DIR)) {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
}

// Random human delay helper
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * 1500));

export async function runStealthScraper(targetUrl = "https://wukonghurtownia.pl") {
  console.log(`[StealthScraper] Launching browser with anti-bot bypass for: ${targetUrl}`);

  // Use persistent context or stealth launch args
  const browser = await chromium.launch({
    headless: true, // Set to false if visual debugging is needed
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-infobars",
      "--window-size=1920,1080",
    ],
  });

  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    viewport: { width: 1920, height: 1080 },
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
    extraHTTPHeaders: {
      "Accept-Language": "pl-PL,pl;q=0.9,en-US;q=0.8",
      "Sec-Ch-Ua": '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
      "Sec-Ch-Ua-Mobile": "?0",
      "Sec-Ch-Ua-Platform": '"Windows"',
    },
  });

  // Inject script to mask navigator.webdriver
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    // Overwrite plugins and languages to look human
    Object.defineProperty(navigator, "languages", { get: () => ["pl-PL", "pl", "en-US", "en"] });
    window.navigator.chrome = { runtime: {} };
  });

  const page = await context.newPage();

  try {
    console.log(`[StealthScraper] Navigating to ${targetUrl}...`);
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    
    // Random human-like delay
    await delay(2000);

    // Human-like scrolling & mouse movement
    console.log(`[StealthScraper] Simulating human-like scroll and mouse movement...`);
    await page.mouse.move(200, 300);
    await page.evaluate(() => window.scrollBy(0, 500));
    await delay(1500);

    const title = await page.title();
    console.log(`[StealthScraper] Page Title: ${title}`);

    // Extract basic product elements (selectors adaptable per wholesale platform)
    const products = await page.$$eval(".product-item, .item, article", (elements) => {
      return elements.slice(0, 10).map((el) => {
        const titleEl = el.querySelector(".title, h2, h3, a");
        const priceEl = el.querySelector(".price, .amount");
        const imgEl = el.querySelector("img");
        return {
          title: titleEl ? titleEl.textContent.trim() : "N/A",
          price: priceEl ? priceEl.textContent.trim() : "N/A",
          image: imgEl ? imgEl.src || imgEl.getAttribute("data-src") : null,
        };
      });
    }).catch(() => []);

    console.log(`[StealthScraper] Extracted ${products.length} raw items from DOM.`);

    const result = {
      url: targetUrl,
      pageTitle: title,
      scrapedAt: new Date().toISOString(),
      products,
    };

    const outputPath = path.join(REPORTS_DIR, "stealth-scrape-result.json");
    fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), "utf-8");
    console.log(`[StealthScraper] Result saved to ${outputPath}`);

    await browser.close();
    return result;
  } catch (err) {
    console.error(`[StealthScraper Error]:`, err.message);
    await browser.close();
    throw err;
  }
}

if (process.argv[1] === import.meta.filename) {
  runStealthScraper().catch(console.error);
}
