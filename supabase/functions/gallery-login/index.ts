import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: "Gallery login is not configured." }, 503);
  }

  let identifier: string;
  let password: string;
  try {
    const body = await request.json();
    identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400);
  }
  if (!identifier || password.length < 1 || password.length > 256) {
    return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
  }

  const isPhone = identifier.startsWith("+");
  let lookupValue: string;
  if (isPhone) {
    const phone = `+${identifier.slice(1).replace(/\D/g, "")}`;
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
    }
    lookupValue = `phone:${phone}`;
  } else {
    const code = identifier.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 6 || code.length > 32) {
      return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
    }
    lookupValue = `code:${code}`;
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: credential, error: credentialError } = await adminClient
    .from("gallery_credentials")
    .select("gallery_id")
    .eq(isPhone ? "phone_hash" : "access_code_hash", await sha256(lookupValue))
    .maybeSingle();

  if (credentialError || !credential) {
    return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
  }

  const { data: gallery, error: galleryError } = await adminClient
    .from("galleries")
    .select("auth_user_id, expires_at")
    .eq("id", credential.gallery_id)
    .maybeSingle();
  if (
    galleryError
    || !gallery
    || (gallery.expires_at && gallery.expires_at < new Date().toISOString().slice(0, 10))
  ) {
    return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
  }

  const { data: authUser, error: userError } = await adminClient.auth.admin.getUserById(gallery.auth_user_id);
  if (userError || !authUser.user?.email) {
    return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
  }

  const { data: login, error: loginError } = await authClient.auth.signInWithPassword({
    email: authUser.user.email,
    password,
  });
  if (loginError || !login.session) {
    return jsonResponse({ error: "Gallery code/phone or password is incorrect." }, 401);
  }

  return jsonResponse({ session: login.session });
});
