# pinyin-source.json

小区/地址用字与常用字的拼音字典，来自 [mozillazg/pinyin-data](https://github.com/mozillazg/pinyin-data)（MIT License，
Copyright (c) 2016 mozillazg），裁剪为知识库用字、GB2312 一级常用字（3755 字）及高频同音字，共 3811 字，格式为：

```json
{ "地": ["di", "de"], "富": ["fu"] }
```

- 每字保留字典读音顺序，第一个为默认读音；声调符号已去掉，`ü` 统一写作 `v`。
- 除知识库用字外，额外收录 GB2312 一级常用字：这些字进入运行时静态表后，用户输入同音错字时不再依赖
  不同浏览器版本的 `Intl.Collator` 兜底猜音（实测旧兜底会把「出」读成 `chou`、「郭」读成 `gun`）。
- `pinyin-preferences.mjs` 中的 `PREFERRED_READINGS` 覆盖上海地名/小区用字的优先读音（如 莘 `xin`、佘 `she`）。
- `src/evidence/pinyin-polyphones.ts` 的 `PLACE_POLYPHONE_CHARS` 是运行时需要展开备选读音的多音字白名单；
  `build-pinyin.mjs` 只把这些字写进 `POLYPHONE_SYLLABLES`，其余多音字只保留首选读音，避免首屏携带永不读取的数据。
- 重新生成运行时表：`node tools/search/build-pinyin.mjs`。
- 如需更新字典：从 pinyin-data 的 `pinyin.txt` 重新裁剪，或直接替换本文件（保持同一 JSON 结构）。
