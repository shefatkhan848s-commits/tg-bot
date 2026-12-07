export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("Bot is Active!");
    const update = await request.json();
    const ADMIN_ID = Number(env.ADMIN_ID);
    const API = "https://telegram.org" + env.BOT_TOKEN;

    const send = async (chat_id, text, reply_markup = null) => {
      const body = { chat_id, text };
      if (reply_markup) body.reply_markup = reply_markup;
      await fetch(API + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    };

    const edit = async (chat_id, message_id, text, reply_markup = null) => {
      const body = { chat_id, message_id, text };
      if (reply_markup) body.reply_markup = reply_markup;
      await fetch(API + "/editMessageText", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    };

    const answerCb = async (id, text = "", alert = false) => {
      await fetch(API + "/answerCallbackQuery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback_query_id: id, text, show_alert: alert }) });
    };

    const sendDoc = async (chat_id, filename, content, caption) => {
      const fd = new FormData();
      fd.append("chat_id", String(chat_id));
      fd.append("caption", caption);
      fd.append("document", new Blob(new Array(content), { type: "text/plain" }), filename);
      await fetch(API + "/sendDocument", { method: "POST", body: fd });
    };

    const userKb = (isAdm) => {
      const rows = new Array(
        new Array("📥 Submit Account", "📊 My Accounts"),
        new Array("💳 Wallet & Payouts", "🌍 Rates & Verify Time")
      );
      if (isAdm) rows.push(new Array("⚙️ Admin Panel"));
      return { keyboard: rows, resize_keyboard: true };
    };

    const adminKb = () => ({
      keyboard: new Array(
        new Array("📋 Review Queue", "📊 Health Stats"),
        new Array("🌍 Country Rate & Time", "⚙️ Global Settings"),
        new Array("📦 Download Sessions", "💸 Payout Requests"),
        new Array("👤 User Control", "📢 Broadcast"),
        new Array("🔙 User Mode")
      ),
      resize_keyboard: true
    });

    const accActions = (id) => ({
      inline_keyboard: new Array(
        new Array(
          { text: "🔑 Req OTP", callback_data: "adm:otp:" + id },
          { text: "✅ Approve", callback_data: "adm:app:" + id },
          { text: "❌ Reject", callback_data: "adm:rej:" + id }
        ),
        new Array(
          { text: "🟢 Good", callback_data: "adm:hl:Good:" + id },
          { text: "❄️ Frozen", callback_data: "adm:hl:Frozen:" + id },
          { text: "🚫 Spam", callback_data: "adm:hl:Spam:" + id },
          { text: "📵 Restricted", callback_data: "adm:hl:Contact Restricted:" + id }
        )
      )
    });

    const getSet = async (k) => {
      const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(k).first();
      return r ? r.value : "";
    };

    if (update.message && update.message.text) {
      const m = update.message;
      const uid = m.from.id;
      const text = m.text.trim();
      const isAdm = uid === ADMIN_ID;

      let user = await env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(uid).first();
      if (!user) {
        await env.DB.prepare("INSERT INTO users (user_id, name) VALUES (?, ?)").bind(uid, m.from.first_name || "User").run();
        user = await env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(uid).first();
      }
      if (user.is_banned && !isAdm) {
        await send(uid, "🚫 Access Denied: Suspended.");
        return new Response("OK");
      }
      const setStep = async (s) => await env.DB.prepare("UPDATE users SET step = ? WHERE user_id = ?").bind(s, uid).run();

      if (text === "/start" || text === "🔙 User Mode") {
        await setStep("");
        await send(uid, "👋 Welcome, " + (m.from.first_name || "User") + "!\nSelect an option:", userKb(isAdm));
        return new Response("OK");
      }
      if (text === "⚙️ Admin Panel" && isAdm) {
        await setStep("");
        await send(uid, "⚙️ Admin Control Panel", adminKb());
        return new Response("OK");
      }
      if (text === "📥 Submit Account") {
        await setStep("");
        const res = await env.DB.prepare("SELECT * FROM categories WHERE is_open = 1").all();
        const cats = res.results || new Array();
        if (cats.length === 0) { await send(uid, "⚠️ No countries open."); return new Response("OK"); }
        const curr = await getSet("curr");
        const btns = cats.map(c => new Array({ text: c.name + " | " + curr + c.rate + " (" + c.verify_time + "s)", callback_data: "ucat:" + c.id }));
        await send(uid, "🌍 Select Country:", { inline_keyboard: btns });
        return new Response("OK");
      }
      if (text === "📊 My Accounts") {
        const res = await env.DB.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY id DESC LIMIT 15").bind(uid).all();
        const rows = res.results || new Array();
        if (rows.length === 0) { await send(uid, "📭 No submissions yet."); return new Response("OK"); }
        const curr = await getSet("curr");
        const lines = new Array("📊 Recent Accounts:\n");
        const otpBtns = new Array();
        for (const r of rows) {
          const rsn = r.reason ? " (" + r.reason + ")" : "";
          lines.push("• #" + r.id + " | " + r.identifier + " — " + r.status + " [" + r.health_status + "] (" + curr + r.rate + ")" + rsn);
          if (r.status === "OTP Required") otpBtns.push(new Array({ text: "🔑 Enter OTP #" + r.id, callback_data: "uotp:" + r.id }));
        }
        await send(uid, lines.join("\n"), otpBtns.length > 0 ? { inline_keyboard: otpBtns } : null);
        return new Response("OK");
      }
      if (text === "💳 Wallet & Payouts") {
        const curr = await getSet("curr");
        const minWd = await getSet("min_wd");
        await send(uid, "💳 Wallet\n\n✅ Available: " + curr + user.avail_bal.toFixed(2) + "\n⏳ Pending: " + curr + user.pend_bal.toFixed(2) + "\n📉 Min Withdraw: " + curr + minWd, {
          inline_keyboard: new Array(new Array({ text: "💸 Withdraw", callback_data: "uwd:start" }, { text: "📜 History", callback_data: "uwd:hist" }))
        });
        return new Response("OK");
      }
      if (text === "🌍 Rates & Verify Time") {
        const res = await env.DB.prepare("SELECT * FROM categories").all();
        const cats = res.results || new Array();
        const curr = await getSet("curr");
        const lines = cats.map(c => "• " + c.name + " — " + curr + c.rate + " | Time: " + c.verify_time + "s | Limit: " + c.daily_limit + "/day (" + (c.is_open ? "🟢 Open" : "🔴 Closed") + ")");
        await send(uid, "🌍 Rates & Verify Time:\n\n" + lines.join("\n"));
        return new Response("OK");
      }
      if (isAdm) {
        if (text === "📋 Review Queue") {
          await send(uid, "📋 Filter Queue:", {
            inline_keyboard: new Array(
              new Array({ text: "⏳ Pending", callback_data: "aq:Pending" }, { text: "🔑 OTP Required", callback_data: "aq:OTP Required" }),
              new Array({ text: "✅ Verified", callback_data: "aq:Verified" }, { text: "❌ Rejected", callback_data: "aq:Rejected" })
            )
          });
          return new Response("OK");
        }
        if (text === "📊 Health Stats") {
          const g = await env.DB.prepare("SELECT COUNT(*) as c FROM accounts WHERE health_status = 'Good'").first();
          const f = await env.DB.prepare("SELECT COUNT(*) as c FROM accounts WHERE health_status = 'Frozen'").first();
          const s = await env.DB.prepare("SELECT COUNT(*) as c FROM accounts WHERE health_status = 'Spam'").first();
          const r = await env.DB.prepare("SELECT COUNT(*) as c FROM accounts WHERE health_status = 'Contact Restricted'").first();
          await send(uid, "📊 Account Health Report\n\n🟢 Good: " + g.c + "\n❄️ Frozen: " + f.c + "\n🚫 Spam: " + s.c + "\n📵 Contact Restricted: " + r.c, {
            inline_keyboard: new Array(
              new Array({ text: "🟢 View Good", callback_data: "ahl:Good" }, { text: "❄️ View Frozen", callback_data: "ahl:Frozen" }),
              new Array({ text: "🚫 View Spam", callback_data: "ahl:Spam" }, { text: "📵 View Restricted", callback_data: "ahl:Contact Restricted" })
            )
          });
          return new Response("OK");
        }
        if (text === "🌍 Country Rate & Time") {
          const res = await env.DB.prepare("SELECT * FROM categories").all();
          const cats = res.results || new Array();
          const curr = await getSet("curr");
          const lines = new Array("🌍 Country Rate & Verify Time:\n");
          const btns = new Array();
          for (const c of cats) {
            lines.push("• " + c.name + " | " + curr + c.rate + " | Time: " + c.verify_time + "s | Limit: " + c.daily_limit + " (" + (c.is_open ? "🟢" : "🔴") + ")");
            btns.push(new Array({ text: "Toggle " + c.name, callback_data: "atcat:" + c.id }, { text: "🗑️ Del " + c.name, callback_data: "adcat:" + c.id }));
          }
          btns.push(new Array({ text: "➕ Add / Edit Country", callback_data: "aadd:cat" }));
          await send(uid, lines.join("\n"), { inline_keyboard: btns });
          return new Response("OK");
        }
        if (text === "⚙️ Global Settings") {
          const twoFa = await getSet("two_fa");
          const vTime = await getSet("verify_time");
          const minWd = await getSet("min_wd");
          const curr = await getSet("curr");
          await send(uid, "⚙️ Global Settings\n\n🔐 Auto 2FA: " + twoFa + "\n⏱️ Default Verify Time: " + vTime + "s\n📉 Min Withdraw: " + curr + minWd + "\n💱 Currency: " + curr, {
            inline_keyboard: new Array(
              new Array({ text: "🔐 Set 2FA", callback_data: "aset:2fa" }, { text: "⏱️ Set Verify Time", callback_data: "aset:verify_time" }),
              new Array({ text: "📉 Set Min Withdraw", callback_data: "aset:min_wd" }, { text: "💱 Set Currency", callback_data: "aset:curr" })
            )
          });
          return new Response("OK");
        }
        if (text === "📦 Download Sessions") {
          const res = await env.DB.prepare("SELECT * FROM accounts WHERE status = 'Verified' ORDER BY id ASC").all();
          const rows = res.results || new Array();
          if (rows.length === 0) { await send(uid, "📭 No verified accounts."); return new Response("OK"); }
          const lines = rows.map(r => "ID:#" + r.id + " | Phone:" + r.identifier + " | OTP:" + (r.otp_code || "N/A") + " | 2FA:" + (r.two_fa_set || "N/A") + " | Health:" + r.health_status + " | Notes:" + r.notes);
          await sendDoc(uid, "verified_sessions.txt", lines.join("\n"), "📦 Total Verified: " + rows.length);
          return new Response("OK");
        }
        if (text === "💸 Payout Requests") {
          const res = await env.DB.prepare("SELECT * FROM withdrawals WHERE status = 'Pending'").all();
          const wds = res.results || new Array();
          if (wds.length === 0) { await send(uid, "✅ No pending payouts."); return new Response("OK"); }
          const curr = await getSet("curr");
          for (const w of wds) {
            await send(uid, "💸 Withdrawal #" + w.id + "\nUser: " + w.user_id + "\nAmount: " + curr + w.amount + "\nMethod: " + w.method + "\nWallet: " + w.wallet, {
              inline_keyboard: new Array(new Array({ text: "✅ Paid", callback_data: "awd:pay:" + w.id }, { text: "❌ Reject", callback_data: "awd:rej:" + w.id }))
            });
          }
          return new Response("OK");
        }
        if (text === "👤 User Control") { await setStep("adm:inspect"); await send(uid, "🔍 Send User ID:"); return new Response("OK"); }
        if (text === "📢 Broadcast") { await setStep("adm:bcast"); await send(uid, "📢 Send announcement:"); return new Response("OK"); }
      }

      if (user.step.startsWith("sub:acc:")) {
        const catId = Number(user.step.split(":").at(2));
        const parts = text.split(" ");
        const identifier = parts.at(0);
        const notes = parts.slice(1).join(" ") || "None";
        await setStep("");
        const cat = await env.DB.prepare("SELECT * FROM categories WHERE id = ?").bind(catId).first();
        if (!cat || !cat.is_open) { await send(uid, "❌ Category closed."); return new Response("OK"); }
        if (await env.DB.prepare("SELECT id FROM accounts WHERE identifier = ?").bind(identifier).first()) { await send(uid, "❌ Already submitted."); return new Response("OK"); }
        const today = new Date().toISOString().slice(0, 10);
        const cnt = await env.DB.prepare("SELECT COUNT(*) as c FROM accounts WHERE cat_id = ? AND created_at LIKE ?").bind(catId, today + "%").first();
        if (cnt.c >= cat.daily_limit) { await send(uid, "❌ Daily limit reached."); return new Response("OK"); }
        const twoFa = await getSet("two_fa");
        const vTime = cat.verify_time || Number(await getSet("verify_time")) || 300;
        const res = await env.DB.prepare("INSERT INTO accounts (user_id, cat_id, identifier, notes, two_fa_set, health_status, rate, status, created_at) VALUES (?, ?, ?, ?, ?, 'Good', ?, 'Pending', ?)").bind(uid, catId, identifier, notes, twoFa, cat.rate, new Date().toISOString()).run();
        await env.DB.prepare("UPDATE users SET pend_bal = pend_bal + ? WHERE user_id = ?").bind(cat.rate, uid).run();
        const accId = res.meta.last_row_id;
        await send(uid, "✅ Submitted! (ID: #" + accId + ")\n📱 Account: " + identifier + "\n🔐 Auto 2FA: " + twoFa + "\n⏱️ Verify Time: " + vTime + "s");
        await send(ADMIN_ID, "🆕 New Account (#" + accId + ")\n👤 User: " + uid + "\n📱 Account: " + identifier + "\n🔐 2FA: " + twoFa + "\n⏱️ Time: " + vTime + "s", accActions(accId));
        return new Response("OK");
      }

      if (user.step.startsWith("sub:otp:")) {
        const accId = Number(user.step.split(":").at(2));
        await setStep("");
        const acc = await env.DB.prepare("SELECT * FROM accounts WHERE id = ?").bind(accId).first();
        if (acc) {
          const twoFa = await getSet("two_fa");
          await env.DB.prepare("UPDATE accounts SET otp_code = ?, two_fa_set = ?, status = 'Pending' WHERE id = ?").bind(text, twoFa, accId).run();
          await send(uid, "✅ OTP " + text + " received for #" + accId + ".\n🔐 Auto 2FA (" + twoFa + ") locked.");
          await send(ADMIN_ID, "📩 OTP Received (#" + accId + ")\n📱 Account: " + acc.identifier + "\n🔑 Code: " + text, accActions(accId));
        }
        return new Response("OK");
      }

      if (user.step.startsWith("wd:wal:")) {
        const method = user.step.replace("wd:wal:", "");
        await setStep("");
        const minWd = Number(await getSet("min_wd"));
        const curr = await getSet("curr");
        if (user.avail_bal < minWd) { await send(uid, "❌ Minimum is " + curr + minWd); return new Response("OK"); }
        const amt = user.avail_bal;
        await env.DB.prepare("UPDATE users SET avail_bal = 0 WHERE user_id = ?").bind(uid).run();
        const res = await env.DB.prepare("INSERT INTO withdrawals (user_id, amount, method, wallet, status) VALUES (?, ?, ?, ?, 'Pending')").bind(uid, amt, method, text).run();
        const wdId = res.meta.last_row_id;
        await send(uid, "✅ Withdrawal #" + wdId + " submitted!");
        await send(ADMIN_ID, "💸 Payout Request #" + wdId + "\nUser: " + uid + "\nAmount: " + curr + amt.toFixed(2) + "\nMethod: " + method + "\nWallet: " + text, {
          inline_keyboard: new Array(new Array({ text: "✅ Paid", callback_data: "awd:pay:" + wdId }, { text: "❌ Reject", callback_data: "awd:rej:" + wdId }))
        });
        return new Response("OK");
      }

      if (isAdm) {
        if (user.step.startsWith("adm:rej:")) {
          const accId = Number(user.step.split(":").at(2));
          await setStep("");
          const rsn = text.toLowerCase() === "none" ? "Rejected by admin" : text;
          const acc = await env.DB.prepare("SELECT * FROM accounts WHERE id = ?").bind(accId).first();
          if (acc && acc.status !== "Rejected") {
            await env.DB.prepare("UPDATE accounts SET status = 'Rejected', reason = ? WHERE id = ?").bind(rsn, accId).run();
            await env.DB.prepare("UPDATE users SET pend_bal = MAX(0, pend_bal - ?) WHERE user_id = ?").bind(acc.rate, acc.user_id).run();
            await send(uid, "❌ Rejected #" + accId);
            await send(acc.user_id, "❌ Rejected (#" + accId + ") " + acc.identifier + "\nReason: " + rsn);
          }
          return new Response("OK");
        }
        if (user.step === "adm:addcat") {
          await setStep("");
          const parts = text.split("|").map(x => x.trim());
          if (parts.length === 4) {
