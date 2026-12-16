import { S3Client, ListBucketsCommand, ListObjectsCommand } from "@aws-sdk/client-s3";

const ACCOUNT_ID = "336a23de17177a83bc57017dcf49e475";
const ACCESS_KEY_ID = "8a83b1c5b0fbbe6356e943a30e977576";
const SECRET_ACCESS_KEY = "f9d8645c9a55f12796c0567f0aba5cd29c3e6bcbe144a0d740be530796765225";
const BUCKET = "mixhurt-images";

const s3 = new S3Client({
  endpoint: `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`,
  region: "auto",
  credentials: { accessKeyId: ACCESS_KEY_ID, secretAccessKey: SECRET_ACCESS_KEY },
  forcePathStyle: true,
});

async function main() {
  try {
    const buckets = await s3.send(new ListBucketsCommand({}));
    console.log("✓ Auth OK. Buckets:", buckets.Buckets?.map(b => b.Name));
  } catch (e) {
    console.error("✗ ListBuckets failed:", e.message);
  }

  try {
    const objects = await s3.send(new ListObjectsCommand({ Bucket: BUCKET, MaxKeys: 5 }));
    console.log("✓ Bucket accessible. Objects:", objects.Contents?.length);
  } catch (e) {
    console.error("✗ ListObjects failed:", e.message);
  }
}

main();
