// Upload pimg/ to Cloudflare R2 and update extra-products.json imageUrl
import { S3Client, PutObjectCommand, CreateBucketCommand, HeadBucketCommand, ListObjectsCommand } from "@aws-sdk/client-s3";
import { readFile, readdir, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";

const ACCOUNT_ID = "336a23de17177a83bc57017dcf49e475";
const ACCESS_KEY_ID = "8a83b1c5b0fbbe6356e943a30e977576";
const SECRET_ACCESS_KEY = "f9d8645c9a55f12796c0567f0aba5cd29c3e6bcbe144a0d740be530796765225";
const BUCKET = "mixhurt-images";
const ENDPOINT = `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`;
const PUBLIC_BASE = `https://${ACCOUNT_ID}.r2.cloudflarestorage.com/${BUCKET}`;

const PIMG_DIR = join(process.cwd(), "public", "pimg");
const JSON_FILE = join(process.cwd(), "public", "pimg", "extra-products.json");

const s3 = new S3Client({
  endpoint: ENDPOINT,
  region: "auto",
  credentials: { accessKeyId: ACCESS_KEY_ID, secretAccessKey: SECRET_ACCESS_KEY },
  forcePathStyle: true,
});

async function ensureBucket() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
    console.log(`✓ Bucket ${BUCKET} exists`);
    return;
  } catch (e) {
    console.log(`Bucket ${BUCKET} not found or inaccessible: ${e.message}`);
  }
  try {
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    console.log(`✓ Created bucket ${BUCKET}`);
  } catch (e) {
    console.error(`✗ Cannot create bucket: ${e.message}`);
    process.exit(1);
  }
}

async function main() {
  await ensureBucket();

  const products = JSON.parse(await readFile(JSON_FILE, "utf8"));
  const files = await readdir(PIMG_DIR);
  const imageFiles = files.filter((f) => f.match(/\.(webp|jpg|jpeg|png)$/i));
  console.log(`Found ${imageFiles.length} images to upload`);

  let uploaded = 0;
  let skipped = 0;
  const urlMap = new Map();

  for (const file of imageFiles) {
    const filePath = join(PIMG_DIR, file);
    const buffer = await readFile(filePath);

    const mime = file.endsWith(".webp") ? "image/webp" : file.endsWith(".png") ? "image/png" : "image/jpeg";

    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: file,
          Body: buffer,
          ContentType: mime,
        })
      );
      urlMap.set(file, `${PUBLIC_BASE}/${file}`);
      uploaded++;
      if (uploaded % 200 === 0) console.log(`Uploaded ${uploaded}/${imageFiles.length}...`);
    } catch (e) {
      console.error(`Failed ${file}: ${e.message}`);
      skipped++;
    }
  }

  // Update extra-products.json imageUrl
  let changed = 0;
  for (const p of products) {
    const oldUrl = p.imageUrl;
    const match = oldUrl.match(/\/([^\/]+\.(?:webp|jpg|jpeg|png))$/i);
    if (match && urlMap.has(match[1])) {
      p.imageUrl = urlMap.get(match[1]);
      changed++;
    }
  }

  await writeFile(JSON_FILE, JSON.stringify(products));
  console.log(`\nDone: uploaded=${uploaded}, skipped=${skipped}, json updated=${changed}`);
  console.log(`Public base URL: ${PUBLIC_BASE}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
