/* IPA session analysis prompt. No network calls; only current graded answers are used. */
"use strict";
window.IPA_SESSION_AI = Object.freeze({
  render(entries, title) {
    const screen = document.getElementById("screen-result");
    if (!screen) return;
    let panel = screen.querySelector(".ipa-session-ai-panel");
    if (!panel) {
      panel = document.createElement("section");
      panel.className = "panel ipa-session-ai-panel";
      panel.innerHTML = '<h3>AIに強点・弱点を相談</h3><p class="ipa-session-ai-note">今回の採点結果をまとめた相談文をコピーし、ChatGPTやClaudeに貼り付けてください。自動送信は行いません。</p><button type="button" class="btn-primary ipa-session-ai-copy">AI学習相談プロンプトをコピー</button><p class="ipa-session-ai-status" role="status" aria-live="polite"></p>';
      screen.querySelector(".score-panel").after(panel);
    }
    const eligible = Array.isArray(entries) && entries.length >= 10 && entries.length <= 100;
    panel.hidden = !eligible;
    const button = panel.querySelector(".ipa-session-ai-copy");
    const status = panel.querySelector(".ipa-session-ai-status");
    button.disabled = !eligible;
    button.textContent = "AI学習相談プロンプトをコピー";
    status.textContent = "";
    button.onclick = null;
    if (!eligible) return;
    button.onclick = async () => {
      try {
        const prompt = this.buildPrompt(entries, title);
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(prompt);
        } else {
          const input = document.createElement("textarea");
          input.value = prompt; input.setAttribute("readonly", "");
          input.style.position = "fixed"; input.style.opacity = "0";
          document.body.append(input);input.select();
          const ok = document.execCommand("copy"); input.remove();
          if (!ok) throw Error("コピー不可");
        }
        button.textContent = "コピーしました";
        status.textContent = "AIに貼り付けて相談できます。";
      } catch (_) { status.textContent = "コピーできませんでした。ブラウザのコピー権限を確認してください。"; }
    };
  },
  buildPrompt(entries, title) {
    const total=entries.length, correct=entries.filter(e=>e.correct===true).length;
    const pending=entries.filter(e=>e.correct===null).length;
    const groups=new Map();
    for (const e of entries) {
      const category=String(e.category||"分野未分類");
      if (!groups.has(category)) groups.set(category,{total:0,correct:0,pending:0});
      const s=groups.get(category);s.total++;
      if (e.correct===true) s.correct++;
      if (e.correct===null) s.pending++;
    }
    const compact=value=>String(value??"").replace(/\s+/g," ").trim();
    const lines=[
      "あなたはIPA情報処理技術者試験の学習コーチです。以下は非公式学習アプリの今回1セッションの採点結果です。",
      "今回解いた問題から根拠に基づき強点・弱点・復習方針を分析してください。個人の全実力を断定しないでください。",
      "分野ごとの出題数に偏りがあるため、1〜2問だけの分野は評価を保留してください。正答率はセッション内の値です。",
      "問題や解説には非公式のオリジナル教材、画像・図表が未再現の過去問、自己判定前の答案が含まれる場合があります。誤りや不確実性をそのまま事実とみなさず、疑問点は確認が必要としてください。",
      "データにない学習歴・知識・正答率を推測で補わないでください。",
      "",`【今回のモード】${title}`,`【今回の得点】${correct}/${total}問（${Math.round(correct/total*100)}%）${pending?`、自己判定保留${pending}問`:""}`,
      "【分野別集計】"
    ];
    for (const [name,s] of groups) lines.push(`- ${name}：${s.correct}/${s.total}問（${Math.round(s.correct/s.total*100)}%）${s.pending?`、保留${s.pending}問`:""}`);
    lines.push("","【各問の結果】","※正解問もテーマ把握のため設問を掲載。誤答・未回答・判定保留は回答・正答・教材解説を掲載。","");
    entries.forEach((e,i)=>{
      const marker=e.correct===true?"○":e.correct===null?"△（判定保留）":"×";
      lines.push(`${i+1}. ${marker} ${compact(e.label||"問"+(i+1))} / ${compact(e.category||"分野未分類")}`);
      lines.push(`   問題：${compact(e.question).slice(0,600)}`);
      if (e.correct!==true) {
        lines.push(`   自分の回答：${compact(e.answer)||"未回答"}`);
        lines.push(`   教材の正答：${compact(e.expected)||"正答の照合が必要"}`);
        if(e.explanation)lines.push(`   教材解説：${compact(e.explanation).slice(0,350)}`);
      }
      if(e.caveat)lines.push(`   注意：${compact(e.caveat)}`);
    });
    lines.push("","【お願いしたい分析】",
      "1. 強点：正答問の分野と内容を具体的に示す。出題数が少ない場合は評価を保留する。",
      "2. 弱点：誤答・未回答・自己判定保留の原因候補を、関連する問題番号とともに整理する。原因の推測は推測と明記する。",
      "3. 復習優先順位：最大5テーマ、関連する問題番号、つまずきの原因とともに示す。",
      "4. 20〜30分で実施できる復習メニューを示す。",
      "5. 丸暗記でなく、情報セキュリティ・アルゴリズム・データ基盤などの概念、仕組み、適用条件や類似概念との対比で理解できるよう助言する。",
      "6. 問題・模範解答に疑義があれば指摘し、未確認のものを断定しない。",
      "日本語で具体的かつ簡潔に回答してください。");
    return lines.join("\n");
  }
});
