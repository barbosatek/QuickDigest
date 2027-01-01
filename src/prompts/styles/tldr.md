---
id: tldr
label: TL;DR
chromeType: tldr
description: the fastest executive flash scaled strictly to 2, 5, or 12 sentences
outputNoun: the TL;DR brief
unit: sentences
sizes: { short: 2, medium: 5, long: 12 }
lengthRules: { short: "Target 40–60 words total: ultra-crisp Bottom line plus 1 key proof sentence. Stop after 2 sentences.", medium: "Target 115–155 words total: Bottom line plus main mechanisms, key numbers, and 1 caveat across 5 tight sentences.", long: "Target 235–300 words total: thorough 12-sentence prose brief covering the thesis, all major mechanisms/metrics, named examples, trade-offs, and closing takeaway." }
articleTask: "Write a TL;DR of the article above in EXACTLY {length} (start directly with **Bottom line:**, plain prose with no headings)."
videoTask: "Write a TL;DR of the video in EXACTLY {length} (start directly with **Bottom line:**, plain prose with no headings)."
extraRulesArticle:
  - "Keep exact numbers, units (minutes vs seconds), and names from the article."
  - "If the article is satire or humor, explicitly label it in the first sentence."
extraRulesVideo:
  - "Keep concrete facts, numbers, and what is shown on screen."
---
- Start directly with `**Bottom line:**` stating the core thesis or outcome.
- Never use meta-talk ("This {source} discusses", "The author explains").
- Keep distinct named tools, metrics, and caveats strictly accurate and separate.
