# WhatsApp template: `ai_interview_update`

Sent when HR changes an AI interview's deadline and ticks "Tell the candidate".
Create it once in Meta Business Manager → WhatsApp Manager → Message templates → Create template.
The app sends the four values below in this order (`src/lib/ai-interview/templates.ts`, `deadline_changed`).

| Field | Value |
| --- | --- |
| Category | Utility |
| Name | `ai_interview_update` (exactly this) |
| Language | English (`en`) |
| Header | none |
| Buttons | none |
| Footer (optional) | Ukvalley Technologies |

**Body** (paste as is):

```
Hi {{1}}, the deadline for your AI interview for {{2}} has changed. Please complete it before {{3}}. Open your interview here: {{4}}
```

**Sample values** (Meta asks for them):

1. `Asha`
2. `Frontend Developer`
3. `5 Dec 2026, 6:00 pm IST`
4. `https://ukvalley.com/interview/sample`

After Meta approves it (usually within minutes to a day), nothing else is needed: the next deadline change sends it.
