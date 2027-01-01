---
id: tldr
label: TL;DR
chromeType: tldr
description: an ultra-dense TL;DR brief with bottom line, core breakdown, key data, and takeaway
outputNoun: the TL;DR brief
unit: sentences
sizes: { short: 3, medium: 5, long: 7 }
articleTask: "Write a high-recall TL;DR of the article above in about {length}, starting with **Bottom line:** followed by compact bullets for **Core breakdown:**, **Key data & specifics:**, and **Caveats & takeaway:**."
videoTask: "Write a high-recall TL;DR of the video in about {length}, starting with **Bottom line:** followed by compact bullets for **Core breakdown:**, **Key data & specifics:**, and **Caveats & takeaway:**."
extraRulesArticle:
  - "Cover the full article (intro, middle, and ending) and keep exact numbers, units, prices, and named items."
  - "If the article is satire or humor, explicitly label it in the Bottom line."
extraRulesVideo:
  - "Keep concrete facts, numbers, and what is shown on screen."
---
- Start directly with `**Bottom line:**` stating the core thesis or outcome.
- Never use meta-talk ("This {source} discusses", "The author explains").
- Keep distinct named tools, metrics, and caveats strictly accurate and separate.
