import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FLY_SERVER_URL = Deno.env.get("FLY_SERVER_URL") || "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// ── Telegram API helpers ──

async function sendMessage(chatId: number, text: string, replyMarkup?: any) {
  const body: any = { chat_id: chatId, text, parse_mode: "HTML" };
  if (replyMarkup) body.reply_markup = JSON.stringify(replyMarkup);
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function editMessage(chatId: number, messageId: number, text: string, replyMarkup?: any) {
  const body: any = { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML" };
  if (replyMarkup) body.reply_markup = JSON.stringify(replyMarkup);
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function answerCallback(callbackQueryId: string, text?: string) {
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
  });
}

// ── DB helpers ──

async function ensureUser(from: any): Promise<boolean> {
  const { data } = await supabase
    .from("telegram_users")
    .select("*")
    .eq("telegram_id", from.id)
    .single();

  if (!data) {
    await supabase.from("telegram_users").insert({
      telegram_id: from.id,
      telegram_username: from.username || null,
      first_name: from.first_name || null,
    });
  }
  return data?.is_admin || false;
}

// Store user state for multi-step flows
const userStates = new Map<number, { action: string; data?: any }>();

// ── Inline keyboard builders ──

function mainMenu(isAdmin: boolean) {
  const buttons: any[][] = [
    [{ text: "📱 Get Account", callback_data: "get_account" }],
    [{ text: "📋 My Account", callback_data: "my_account" }],
  ];
  if (isAdmin) {
    buttons.push(
      [{ text: "➕ Add Number", callback_data: "add_number" }, { text: "📊 List All", callback_data: "list_all" }],
      [{ text: "👑 Make Admin", callback_data: "make_admin" }],
    );
  }
  return { inline_keyboard: buttons };
}

// ── Handlers ──

async function handleStart(chatId: number, from: any) {
  const isAdmin = await ensureUser(from);
  await sendMessage(
    chatId,
    `👋 Welcome <b>${from.first_name || "User"}</b>!\n\nChoose an option below:`,
    mainMenu(isAdmin),
  );
}

async function handleCallback(callbackQuery: any) {
  const { id: cbId, data, message, from } = callbackQuery;
  const chatId = message.chat.id;
  const msgId = message.message_id;
  const isAdmin = await ensureUser(from);

  await answerCallback(cbId);

  switch (data) {
    case "get_account": {
      const { data: existing } = await supabase
        .from("whatsapp_accounts")
        .select("*")
        .eq("assigned_to", from.id)
        .eq("status", "assigned")
        .single();

      if (existing) {
        await editMessage(chatId, msgId, `📱 You already have: <b>${existing.phone_number}</b>`, {
          inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
        });
        return;
      }

      const { data: available } = await supabase
        .from("whatsapp_accounts")
        .select("*")
        .eq("status", "available")
        .limit(1)
        .single();

      if (!available) {
        await editMessage(chatId, msgId, "😔 No accounts available right now.", {
          inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
        });
        return;
      }

      const { error } = await supabase
        .from("whatsapp_accounts")
        .update({ assigned_to: from.id, status: "assigned" })
        .eq("id", available.id);

      if (error) {
        await editMessage(chatId, msgId, `❌ Error: ${error.message}`);
      } else {
        await editMessage(chatId, msgId, `🎉 You got: <b>${available.phone_number}</b>`, {
          inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
        });
      }
      break;
    }

    case "my_account": {
      const { data: myAcc } = await supabase
        .from("whatsapp_accounts")
        .select("*")
        .eq("assigned_to", from.id)
        .eq("status", "assigned")
        .single();

      await editMessage(
        chatId,
        msgId,
        myAcc
          ? `📱 Your WhatsApp: <b>${myAcc.phone_number}</b>`
          : "You don't have any assigned account. Use <b>Get Account</b> to get one!",
        { inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]] },
      );
      break;
    }

    case "add_number": {
      if (!isAdmin) { await answerCallback(cbId, "❌ Admin only"); return; }
      await editMessage(chatId, msgId, "📱 Send me the WhatsApp number (e.g. <code>+1234567890</code>):");
      userStates.set(from.id, { action: "awaiting_phone" });
      break;
    }

    case "start_pairing": {
      if (!isAdmin) return;
      const state = userStates.get(from.id);
      if (!state?.data?.phone) return;

      if (!FLY_SERVER_URL) {
        await sendMessage(chatId, "❌ Fly.io server not configured. Set FLY_SERVER_URL secret.");
        return;
      }

      await editMessage(chatId, msgId, `⏳ Starting WhatsApp pairing for <b>${state.data.phone}</b>...`);

      try {
        const res = await fetch(`${FLY_SERVER_URL}/pair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: state.data.phone }),
        });
        const result = await res.json();

        if (result.pairingCode) {
          await sendMessage(
            chatId,
            `🔑 <b>Pairing Code:</b> <code>${result.pairingCode}</code>\n\n` +
            `Open WhatsApp on the phone → Settings → Linked Devices → Link a Device → Enter this code.\n\n` +
            `After linking, click below:`,
            { inline_keyboard: [
              [{ text: "✅ Done, Verify", callback_data: `verify_pair_${state.data.phone}` }],
              [{ text: "❌ Cancel", callback_data: "back_menu" }],
            ]},
          );
        } else {
          await sendMessage(chatId, `❌ Pairing failed: ${result.error || "Unknown error"}`, {
            inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
          });
        }
      } catch (err: any) {
        await sendMessage(chatId, `❌ Server error: ${err.message}`, {
          inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
        });
      }
      break;
    }

    case "list_all": {
      if (!isAdmin) { await answerCallback(cbId, "❌ Admin only"); return; }
      const { data: accounts } = await supabase
        .from("whatsapp_accounts")
        .select("*")
        .order("created_at", { ascending: false });

      if (!accounts?.length) {
        await editMessage(chatId, msgId, "No accounts in database.", {
          inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
        });
        return;
      }

      const emoji: Record<string, string> = { available: "🟢", pending_otp: "🟡", verified: "🔵", assigned: "🔴" };
      const list = accounts
        .map((a) => `${emoji[a.status] || "⚪"} ${a.phone_number} - ${a.status}${a.assigned_to ? ` (→${a.assigned_to})` : ""}`)
        .join("\n");

      await editMessage(chatId, msgId, `📋 <b>All Accounts:</b>\n\n${list}`, {
        inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
      });
      break;
    }

    case "make_admin": {
      if (!isAdmin) return;
      await editMessage(chatId, msgId, "👑 Send me the Telegram ID of the user to make admin:");
      userStates.set(from.id, { action: "awaiting_admin_id" });
      break;
    }

    case "back_menu": {
      userStates.delete(from.id);
      await editMessage(chatId, msgId, "Choose an option:", mainMenu(isAdmin));
      break;
    }

    default: {
      // Handle dynamic callbacks like verify_pair_+1234567890
      if (data?.startsWith("verify_pair_")) {
        const phone = data.replace("verify_pair_", "");
        try {
          const res = await fetch(`${FLY_SERVER_URL}/status`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ phone }),
          });
          const result = await res.json();

          if (result.connected) {
            await supabase
              .from("whatsapp_accounts")
              .update({ status: "available", otp_verified: true })
              .eq("phone_number", phone);

            await editMessage(chatId, msgId, `✅ <b>${phone}</b> is now linked and available!`, {
              inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
            });
          } else {
            await editMessage(chatId, msgId, `⏳ Not linked yet. Please complete pairing on WhatsApp and try again.`, {
              inline_keyboard: [
                [{ text: "🔄 Check Again", callback_data: `verify_pair_${phone}` }],
                [{ text: "🔙 Back to Menu", callback_data: "back_menu" }],
              ],
            });
          }
        } catch (err: any) {
          await sendMessage(chatId, `❌ Server error: ${err.message}`);
        }
      }
    }
  }
}

async function handleTextMessage(chatId: number, text: string, from: any) {
  const isAdmin = await ensureUser(from);

  // Check if user is in a multi-step flow
  const state = userStates.get(from.id);

  if (state?.action === "awaiting_phone" && isAdmin) {
    const phone = text.trim();
    if (!phone.startsWith("+")) {
      await sendMessage(chatId, "❌ Please send a valid number starting with + (e.g. <code>+1234567890</code>)");
      return;
    }

    const { error } = await supabase.from("whatsapp_accounts").insert({
      phone_number: phone,
      status: "pending_otp",
      added_by: from.id,
    });

    if (error) {
      await sendMessage(chatId, `❌ Error: ${error.message}`, {
        inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]],
      });
    } else {
      userStates.set(from.id, { action: "phone_added", data: { phone } });
      await sendMessage(
        chatId,
        `✅ Number <b>${phone}</b> added!\n\nWhat would you like to do?`,
        { inline_keyboard: [
          [{ text: "🔗 Start WhatsApp Pairing", callback_data: "start_pairing" }],
          [{ text: "🔙 Back to Menu", callback_data: "back_menu" }],
        ]},
      );
    }
    return;
  }

  if (state?.action === "awaiting_admin_id" && isAdmin) {
    const targetId = parseInt(text.trim());
    if (isNaN(targetId)) {
      await sendMessage(chatId, "❌ Please send a valid numeric Telegram ID.");
      return;
    }

    const { error } = await supabase
      .from("telegram_users")
      .update({ is_admin: true })
      .eq("telegram_id", targetId);

    userStates.delete(from.id);
    await sendMessage(
      chatId,
      error ? `❌ Error: ${error.message}` : `✅ User ${targetId} is now admin.`,
      { inline_keyboard: [[{ text: "🔙 Back to Menu", callback_data: "back_menu" }]] },
    );
    return;
  }

  // Default: treat as /start
  if (text.startsWith("/start")) {
    await handleStart(chatId, from);
  } else {
    await sendMessage(chatId, "Use the menu buttons below:", mainMenu(isAdmin));
  }
}

// ── Main handler ──

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const update = await req.json();

    if (update.callback_query) {
      await handleCallback(update.callback_query);
    } else if (update.message?.text) {
      const { chat, text, from } = update.message;
      await handleTextMessage(chat.id, text, from);
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("Error:", error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
