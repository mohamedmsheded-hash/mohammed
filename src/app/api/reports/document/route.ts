import { getAuthenticatedProfile } from "@/lib/supabase/auth";
import { reportDocumentSchema } from "@/lib/reports";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    const requestId = new URL(request.url).searchParams.get("requestId");
    if (!requestId) return Response.json({ error: "معرف التقرير مطلوب." }, { status: 400 });

    const { data, error } = await supabase
      .from("report_documents")
      .select("report_document")
      .eq("organization_id", profile.organization_id)
      .eq("request_id", requestId)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (error) return Response.json({ error: "تعذر تحميل بيانات التقرير المحفوظة." }, { status: 500 });
    if (!data) return Response.json({ error: "تعذر العثور على التقرير المطلوب. أعد فتحه من صفحة التقرير." }, { status: 404 });

    const parsed = reportDocumentSchema.safeParse(data.report_document);
    if (!parsed.success) return Response.json({ error: "بيانات التقرير المحفوظة غير صالحة. أعد إنشاء التقرير." }, { status: 422 });
    return Response.json({ report: parsed.data });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "تعذر تحميل التقرير." }, { status: 401 });
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    const body = await request.json();
    const requestId = typeof body.requestId === "string" ? body.requestId : "";
    const parsed = reportDocumentSchema.safeParse(body.report);

    if (!requestId) return Response.json({ error: "معرف التقرير مطلوب." }, { status: 400 });
    if (!parsed.success) return Response.json({ error: "بيانات التقرير غير صالحة." }, { status: 422 });

    const { error } = await supabase
      .from("report_documents")
      .upsert({
        organization_id: profile.organization_id,
        request_id: requestId,
        report_document: parsed.data,
        created_by: profile.id,
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      }, { onConflict: "organization_id,request_id" });

    if (error) return Response.json({ error: "تعذر حفظ نسخة التقرير للطباعة." }, { status: 500 });
    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "تعذر حفظ التقرير." }, { status: 401 });
  }
}
