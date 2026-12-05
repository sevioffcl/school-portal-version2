// Supabase Edge Function "manage-students" (runs on Deno on the server, not in the browser).
// Lets a teacher create student accounts in bulk, or reset a student's password. Called from students.js.
// It needs the service role key (admin rights) to create users, which is why this cannot run in the browser.
// Every request is checked: the caller must be signed in and have the teacher role.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Lets the web app (another origin) call this function from the browser.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Sends a JSON response with the given HTTP status.
function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Handles each request.
Deno.serve(async (request) => {
  // Browser preflight check before the real request.
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? request.headers.get("apikey") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // A client acting as the caller (using their sign-in token), used only to find out who they are.
  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: request.headers.get("Authorization") ?? "" } },
  });

  const { data: userData } = await caller.auth.getUser();

  if (!userData.user) {
    return reply({ error: "You are not signed in." }, 401);
  }

  // Admin client with full rights. Used only after the caller is confirmed to be a teacher.
  const admin = createClient(url, serviceKey);

  // Only teachers may continue.
  const { data: me } = await admin.from("profiles").select("role").eq("id", userData.user.id).single();

  if (!me || me.role !== "teacher") {
    return reply({ error: "Only teachers can manage student accounts." }, 403);
  }

  const body = await request.json();

  // Action "reset": set a new password (8+ characters) for one student account. Teacher accounts cannot be reset here.
  if (body.action === "reset") {
    const userId = String(body.user_id ?? "");
    const password = String(body.password ?? "");

    if (!userId || password.length < 8) {
      return reply({ error: "A user and a password of at least 8 characters are required." }, 400);
    }

    const { data: target } = await admin.from("profiles").select("role").eq("id", userId).single();

    if (!target || target.role !== "student") {
      return reply({ error: "Passwords can only be reset for student accounts." }, 403);
    }

    const { error } = await admin.auth.admin.updateUserById(userId, { password });

    if (error) {
      return reply({ error: error.message }, 400);
    }

    return reply({ ok: true });
  }

  // Default action: create accounts. Accepts 1 to 100 students per request.
  const students = body.students;

  if (!Array.isArray(students) || students.length === 0 || students.length > 100) {
    return reply({ error: "Send between 1 and 100 students at a time." }, 400);
  }

  const results = [];

  // Create each student separately and report success or the error for each one, so one bad line does not stop the rest.
  for (const student of students) {
    const email = String(student.email ?? "").trim().toLowerCase();
    const fullName = String(student.full_name ?? "").trim();
    const studentId = String(student.student_id ?? "").trim();
    const section = String(student.section ?? "").trim();
    const password = String(student.password ?? "");

    if (!email || !fullName || !studentId || password.length < 8) {
      results.push({ email, ok: false, error: "Name, student ID, email and password are required." });
      continue;
    }

    // Create the sign-in account (email already confirmed, so the student can log in right away).
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (error || !created.user) {
      results.push({ email, ok: false, error: error?.message ?? "Could not create the account." });
      continue;
    }

    // Create the matching profile with the student role, section and student ID.
    const { error: profileError } = await admin.from("profiles").insert({
      id: created.user.id,
      full_name: fullName,
      role: "student",
      section,
      student_id: studentId,
    });

    // If the profile fails (e.g. duplicate student ID), delete the new account so no half-made account is left.
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      results.push({
        email,
        ok: false,
        error: profileError.code === "23505" ? "That student ID is already registered." : profileError.message,
      });
      continue;
    }

    results.push({ email, ok: true });
  }

  return reply({ results });
});
