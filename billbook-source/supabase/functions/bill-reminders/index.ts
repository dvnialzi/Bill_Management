import { createClient } from "npm:@supabase/supabase-js@2.89.0";
import { timingSafeEqual } from "node:crypto";

interface Reminder {
  id: string;
  name: string;
  amount: number;
  due_date: string;
  reminder_days: number;
  email: string;
}

const encoder = new TextEncoder();
const currency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const dateFormat = new Intl.DateTimeFormat("en-MY", { dateStyle: "long", timeZone: "UTC" });

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = Deno.env.get("BILLBOOK_CRON_SECRET");
  const presented = encoder.encode(request.headers.get("x-billbook-secret") ?? "");
  const expected = encoder.encode(secret ?? "");
  if (!secret || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("REMINDER_FROM");
  if (!resendKey || !from) return new Response("Email configuration missing", { status: 500 });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await supabase.rpc("pending_bill_reminders");
  if (error) {
    console.error("Unable to load reminders", error.code);
    return new Response("Unable to load reminders", { status: 500 });
  }

  let sent = 0;
  let failed = 0;
  for (const bill of data as Reminder[]) {
    const identity = {
      bill_id: bill.id,
      due_date: bill.due_date,
      reminder_days: bill.reminder_days,
    };
    try {
      // Recheck immediately before delivery in case the user paid or edited this bill.
      const { data: current, error: lookupError } = await supabase.from("bill_entries")
        .select("name,amount,reminder_email").eq("id", bill.id).eq("due_date", bill.due_date)
        .eq("reminder_days", bill.reminder_days).is("paid_at", null).maybeSingle();
      if (lookupError) throw new Error("Bill check failed");
      if (!current) continue;

      const name = current.name.replace(/[\r\n]+/g, " ");
      const amount = currency.format(current.amount);
      const due = dateFormat.format(new Date(bill.due_date));
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + resendKey,
          "Content-Type": "application/json",
          "Idempotency-Key": "billbook/" + bill.id + "/" + bill.due_date + "/" + bill.reminder_days,
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          from, to: [current.reminder_email ?? bill.email], subject: "Bill reminder · " + name,
          text: name + " has an unpaid balance of " + amount + " and is due on " + due + ".\n\nOpen Billbook to update the payment status.",
        }),
      });
      if (!response.ok) throw new Error("Email provider returned " + response.status);
      const { error: logError } = await supabase.from("bill_reminder_log").upsert(identity, {
        onConflict: "bill_id,due_date,reminder_days", ignoreDuplicates: true,
      });
      if (logError) throw new Error("Delivery log could not be saved");
      sent++;
    } catch (problem) {
      console.error("Reminder delivery failed", bill.id, (problem as Error).message);
      failed++;
    }
  }
  return Response.json({ sent, failed }, { status: failed ? 502 : 200 });
});
