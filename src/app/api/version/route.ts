export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const buildTime = process.env.VERCEL_BUILD_TIME
  || process.env.BUILD_TIME
  || new Date().toISOString();

export async function GET() {
  return Response.json({
    commit: process.env.VERCEL_GIT_COMMIT_SHA || process.env.COMMIT_SHA || "unknown",
    buildTime,
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
