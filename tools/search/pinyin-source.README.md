# pinyin-source.json

小区/地址用字的拼音字典，来自 [mozillazg/pinyin-data](https://github.com/mozillazg/pinyin-data)（MIT License，
Copyright (c) 2016 mozillazg），已裁剪为知识库出现的 765 个汉字及高频同音字，格式为：

```json
{ "地": ["di", "de"], "富": ["fu"] }
```

- 每字保留字典读音顺序，第一个为默认读音。
- `pinyin-preferences.mjs` 中的 `PREFERRED_READINGS` 覆盖上海地名/小区用字的优先读音（如 莘 `xin`、佘 `she`）。
- 重新生成运行时表：`node tools/search/build-pinyin.mjs`。
- 如需更新字典：从 pinyin-data 的 `pinyin.txt` 重新裁剪，或直接替换本文件（保持同一 JSON 结构）。
