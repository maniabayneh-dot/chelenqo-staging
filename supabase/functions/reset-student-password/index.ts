import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const randomPassword = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("") + "a9!";
};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ success: false, error: "Server configuration is incomplete." }, 500);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ success: false, error: "Administrator sign-in required." }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !user) return json({ success: false, error: "Session invalid. Sign in again." }, 401);
  const { data: actor } = await admin.from("profiles").select("role,school_id").eq("id", user.id).maybeSingle();
  if (actor?.role !== "admin" || actor?.school_id !== "CHELENQO") return json({ success: false, error: "Only a CHELENQO administrator can reset student passwords." }, 403);
  let student_code = "";
  try {
    student_code = String((await req.json())?.student_code ?? "").trim().toUpperCase();
    if (!/^CHS-(09|10|11|12)-[0-9]{4,}$/.test(student_code)) throw new Error("Invalid CHELENQO student ID.");
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : "Invalid request." }, 400);
  }
  const { data: profile, error } = await admin.from("profiles").select("id,student_code,full_name,role,school_id").eq("student_code", student_code).maybeSingle();
  if (error || !profile || profile.role !== "student" || profile.school_id !== "CHELENQO") return json({ success: false, error: "CHELENQO student account not found." }, 404);
  const temporary_password = randomPassword();
  const { error: updateError } = await admin.auth.admin.updateUserById(profile.id, { password: temporary_password });
  if (updateError) return json({ success: false, error: "Could not reset the authentication password." }, 500);
  const { error: flagError } = await admin.from("profiles").update({ must_change_password: true }).eq("id", profile.id);
  if (flagError) return json({ success: false, error: "Password reset, but first-login flag update failed. Contact administrator." }, 500);
  return json({ success: true, student_code, full_name: profile.full_name, temporary_password });
});