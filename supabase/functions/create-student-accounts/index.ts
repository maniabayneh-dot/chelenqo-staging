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
function normalizeRow(row: any) {
  const full_name = String(row?.full_name ?? "").trim().replace(/\s+/g, " ");
  const grade_level = Number(row?.grade_level);
  const section = String(row?.section ?? "").trim();
  const stream = String(row?.stream ?? "").trim();
  const age = row?.age === null || row?.age === undefined || row?.age === "" ? null : Number(row.age);
  const sex = row?.sex === null || row?.sex === undefined || row?.sex === "" ? null : String(row.sex).trim();
  if (!full_name || full_name.length > 120) throw new Error("Each student needs a name (maximum 120 characters).");
  if (![9, 10, 11, 12].includes(grade_level)) throw new Error("Grade must be 9, 10, 11 or 12.");
  if (!section || section.length > 20) throw new Error("Each student needs a section (maximum 20 characters).");
  const allowed = grade_level <= 10 ? ["General"] : ["Natural Science", "Social Science"];
  if (!allowed.includes(stream)) throw new Error("Invalid stream for Grade " + grade_level + ".");
  if (age !== null && (!Number.isInteger(age) || age < 10 || age > 30)) throw new Error("Age must be a whole number from 10 to 30.");
  if (sex !== null && !["Female", "Male", "Prefer not to say"].includes(sex)) throw new Error("Invalid sex value.");
  return { full_name, grade_level, section, stream, age, sex };
}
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
  const { data: actor, error: actorError } = await admin.from("profiles").select("role,school_id").eq("id", user.id).maybeSingle();
  if (actorError || actor?.role !== "admin" || actor?.school_id !== "CHELENQO") {
    return json({ success: false, error: "Only a CHELENQO administrator can create student accounts." }, 403);
  }
  let rows: any[];
  try {
    const body = await req.json();
    if (!Array.isArray(body?.rows) || body.rows.length < 1 || body.rows.length > 100) throw new Error("Submit between 1 and 100 students per batch.");
    rows = body.rows.map(normalizeRow);
    const seen = new Set<string>();
    for (const row of rows) {
      const key = [row.full_name.toLowerCase(), row.grade_level, row.section.toLowerCase(), row.stream].join("|");
      if (seen.has(key)) throw new Error("Duplicate student row: " + row.full_name);
      seen.add(key);
    }
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : "Invalid student list." }, 400);
  }
  const credentials: any[] = [];
  const failures: any[] = [];
  const gradeCounts = new Map<number, number>();
  for (const row of rows) gradeCounts.set(row.grade_level, (gradeCounts.get(row.grade_level) ?? 0) + 1);
  const starts = new Map<number, number>();
  for (const [grade, count] of gradeCounts) {
    const { data, error } = await admin.rpc("reserve_student_code_range", { p_grade_level: grade, p_count: count });
    if (error || !Number.isInteger(data)) return json({ success: false, error: "Could not reserve unique student IDs. No accounts were created." }, 500);
    starts.set(grade, data);
  }
  const offsets = new Map<number, number>();
  for (const row of rows) {
    const sequence = (starts.get(row.grade_level) ?? 1) + (offsets.get(row.grade_level) ?? 0);
    offsets.set(row.grade_level, (offsets.get(row.grade_level) ?? 0) + 1);
    const student_id = "CHS-" + String(row.grade_level).padStart(2, "0") + "-" + String(sequence).padStart(4, "0");
    const email = student_id.toLowerCase().replaceAll("-", "") + "@students.chelenqo.invalid";
    const temporary_password = randomPassword();
    const { data: created, error: createError } = await admin.auth.admin.createUser({ email, password: temporary_password, email_confirm: true });
    if (createError || !created.user) {
      failures.push({ student_id, full_name: row.full_name, error: createError?.message ?? "Authentication account creation failed." });
      continue;
    }
    const { error: profileError } = await admin.from("profiles").insert({
      id: created.user.id, full_name: row.full_name, school_id: "CHELENQO",
      grade_level: row.grade_level, section: row.section, role: "student",
      student_code: student_id, stream: row.stream, age: row.age, sex: row.sex,
      must_change_password: true,
    });
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      failures.push({ student_id, full_name: row.full_name, error: "Profile save failed; authentication account rolled back. " + profileError.message });
      continue;
    }
    credentials.push({ student_id, full_name: row.full_name, grade_level: row.grade_level, stream: row.stream, section: row.section, age: row.age, sex: row.sex, temporary_password });
  }
  return json({ success: credentials.length > 0, created: credentials.length, failed: failures.length, credentials, failures,
    message: credentials.length + " account(s) created; " + failures.length + " failed." }, credentials.length ? 200 : 400);
});