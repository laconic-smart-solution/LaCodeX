# Claude key နဲ့ LCN API key စီးဆင်းပုံ

အသုံးပြုသူ Profile ထဲက Claude API key ထည့်တဲ့အပိုင်းကို ဖယ်ထားပါပြီ။ အသုံးပြုသူကိုယ်တိုင် Claude key မထည့်တော့ပါ။ Admin က Users ဇယားထဲမှာပဲ key နှစ်မျိုးကို စီမံပါတယ်။

## ဘယ်သူက ဘာထည့်သလဲ

| Key | ဘယ်သူထည့်သလဲ | ဘယ်မှာလဲ | ဘယ်လိုသိမ်းသလဲ | ဘယ်သူမြင်သလဲ |
|---|---|---|---|---|
| Claude (Anthropic) key `sk-ant-…` | Admin | Admin → Users → **Set Claude key** | ကုဒ်ဝှက်ပြီး secret store ထဲမှာ။ ဒေတာဘေ့စ်မှာ နောက်ဆုံး စာလုံး ၄ လုံး (`claude_key_hint`) ပဲ | Admin က ဇယားမှာ `…WXYZ` လို အဆုံးသတ်ကိုပဲ မြင်တယ်။ အပြည့်အစုံ ပြန်မပြ |
| Laconic key `lcn_…` | အသုံးပြုသူကိုယ်တိုင် (Admin ကလည်း လုပ်နိုင်တယ်) | Profile → **LCN API key**၊ သို့မဟုတ် Admin → Users → **LCN key** | SHA-256 hash ပဲ သိမ်းတယ်။ prefix (ဥပမာ `lcn_ab12cd`) ကို ပြတယ် | အပြည့်အစုံကို Generate လုပ်တဲ့အချိန် **တစ်ခါတည်း** ပြတယ် |

## Admin လုပ်ရမည့် အဆင့်

1. **Users & Departments** စာမျက်နှာကို ဖွင့်ပါ။
2. အသုံးပြုသူအတန်းမှာ **Set Claude key** ကို နှိပ်ပြီး Anthropic က ထုတ်ပေးထားတဲ့ key (`sk-ant-` နဲ့ စရမယ်) ကို ကူးထည့်ပါ။ **Save key** နှိပ်ပါ။
   - ဒီ key ကို server က Claude ခေါ်တဲ့အခါ သုံးပါတယ်။
   - ဖျက်ချင်ရင် ဒီအကွက်ထဲက **Remove** ကို နှိပ်ပါ။
3. Claude သုံးခွင့်ကို **Approve** လုပ်ပါ (`Claude Access` က `APPROVED` ဖြစ်ရမယ်)။ မဖြစ်သေးရင် proxy က ငြင်းပါလိမ့်မယ်။
4. **LCN key** ကို နှိပ်ပြီး **Generate LCN key** လုပ်ပါ။
   - ပေါ်လာတဲ့ `lcn_…` key အပြည့်အစုံကို ချက်ချင်း ကူးပါ။ ဒီစာမျက်နှာကို ပိတ်လိုက်ရင် ပြန်မပြတော့ပါ။
   - ဇယားမှာ `lcn_ab12cd…` လို prefix ပဲ ကျန်ပါမယ်။
   - **Regenerate** လုပ်ရင် အဟောင်းချက်ချင်း ပျက်ပါတယ်။ အသုံးပြုသူကို key အသစ် ပြန်ပေးရပါမယ်။

## အသုံးပြုသူ ဘယ်လိုထုတ်ပြီး ဘယ်လိုသုံးသလဲ

1. Profile ကို ဖွင့်ပြီး **Generate LCN key** ကို နှိပ်ပါ။
2. ပေါ်လာတဲ့ `lcn_…` key အပြည့်အစုံကို ချက်ချင်း ကူးပါ။ ဒီအကွက်ကို ပိတ်လိုက်ရင် ပြန်မပြတော့ပါ။
3. **Regenerate** လုပ်ရင် အဟောင်းချက်ချင်း ပျက်ပါတယ်။
4. ကူးထားတဲ့ key ကို ကိုယ့် tool ထဲက Laconic proxy ကို ပို့ဖို့ သုံးပါ။ Claude key အစစ်ကို tool ထဲ မထည့်ပါ။

Claude Code CLI ဥပမာ —

```bash
set ANTHROPIC_BASE_URL=https://<laconic-host>/api/v1/llm
set ANTHROPIC_API_KEY=lcn_........
```

`ANTHROPIC_API_KEY` နေရာမှာ LCN key ကို ထားပါ။ `sk-ant-…` မဟုတ်ပါ။

Desktop app ထဲက local session တွေကတော့ အရင်အတိုင်း ကာလတို device token ကို သုံးပါတယ်။ အဲဒီလမ်းကြောင်းအတွက်လည်း Admin သိမ်းထားတဲ့ Claude key အစစ် လိုအပ်ပါတယ်။

## တောင်းဆိုမှုတစ်ခု ဘယ်လိုသွားသလဲ

```text
Claude Code CLI  (သို့)  Desktop app
        │  Authorization / x-api-key
        │  • ပြင်ပ tool → lcn_… 
        │  • Desktop session → lac_dev_…
        ▼
Laconic  /api/v1/llm/v1/messages
        │  1. LCN ဆိုရင် hash နဲ့ အသုံးပြုသူကို ရှာတယ်
        │     device token ဆိုရင် device / session ကို စစ်တယ်
        │  2. အကောင့် active ဖြစ်ရမယ်၊ Claude access က APPROVED ဖြစ်ရမယ်
        │  3. ဒီအသုံးပြုသူအတွက် Claude key အစစ် ရှိမရှိ စစ်တယ်
        ▼
LiteLLM  (virtual key နဲ့ အထဲဝင်)
        │  hook က secret store ထဲက sk-ant-… ကို ဖတ်ပြီး
        ▼
Anthropic Claude API   ← ဒီမှာ Claude key အစစ်နဲ့ ခေါ်တယ်
```

LCN key ကို Anthropic ဆီ တိုက်ရိုက် မပို့ပါ။ Claude key အစစ်ကို client ဆီ ပြန်မပို့ပါ။

## မအောင်မြင်ရင်

| လက္ခဏာ | အကြောင်းရင်း |
|---|---|
| `ANTHROPIC_KEY_MISSING` | ဒီအသုံးပြုသူအတွက် Admin က Claude key မသိမ်းရသေး |
| `CLAUDE_ACCESS_NOT_ENABLED` | Claude access က `APPROVED` မဖြစ်သေး |
| `401 Invalid API key` | LCN key မှားနေတယ်၊ သို့မဟုတ် Regenerate လုပ်လို့ အဟောင်း ပျက်သွားပြီ |
| Profile မှာ Claude key အကွက် မတွေ့တော့ | ရည်ရွယ်ချက်အတိုင်း ဖယ်ထားတာပါ။ Admin ပဲ သတ်မှတ်နိုင်ပါတယ် |
