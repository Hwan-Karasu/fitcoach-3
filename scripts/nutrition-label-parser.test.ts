import assert from "node:assert/strict";
import test from "node:test";
import { parseNutritionLabel } from "../apps/mobile/src/features/nutrition/domain/ParseNutritionLabel.ts";
import { readOcrDocument, type OcrDocument, type OcrToken } from "../apps/mobile/src/features/nutrition/domain/NutritionLabel.ts";
import { scanNutritionLabel } from "../apps/mobile/src/features/nutrition/application/ScanNutritionLabel.ts";

function word(text: string, x: number, y: number, width = 0.15, confidence = 0.95): OcrToken {
  return { text, x, y, width, height: 0.035, confidence };
}
const doc = (tokens: readonly OcrToken[]): OcrDocument => ({ width: 1000, height: 1000, engine: "synthetic-test-fixture", tokens });
function lines(...texts: string[]): OcrDocument {
  return doc(texts.flatMap((text, index) => {
    let x = 0.03;
    const scale = Math.min(1, 0.9 / (text.length * 0.016 + text.split(" ").length * 0.015));
    return text.split(" ").map((text) => {
      const token = word(text, x, 0.05 + index * 0.09, text.length * 0.016 * scale);
      x += token.width + 0.015 * scale;
      return token;
    });
  }));
}

test("русская таблица: сотые, ноль и ккал, включая единицы перед значением", () => {
  const parsed = parseNutritionLabel(lines("Пищевая ценность на 100 г", "Энергетическая ценность 120 ккал", "Белки, г 2,55", "Жиры 0 г", "Углеводы 27.45 г"));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 12000, proteinX100: 255, fatX100: 0, carbsX100: 2745 });
});

test("точка перед десятичным значением не скрывает знак ограничения", () => {
  assert.equal(parseNutritionLabel(lines("На 100 мл", "Grasa .0,1g")).nutrients.fatX100, 10);
  assert.equal(parseNutritionLabel(lines("На 100 мл", "Fat <.0,1g")).nutrients.fatX100, null);
  assert.equal(parseNutritionLabel(lines("На 100 мл", "Fat .1g")).nutrients.fatX100, null);
});

test("первый перевод в многоязычной таблице связывается с числом на своей строке", () => {
  const parsed = parseNutritionLabel(lines("100 g", "Brennwert 1525 kJ / 365 kcal",
    "Fett / 3,6 g", "fat / matières grasses", "davon gesättigte Fettsäuren 0,8 g",
    "Kohlenhydrate / 73 g", "carbohydrate / glucides", "davon Zucker 1,1 g",
    "Eiweiß / 8,5 g", "protein / protéines"));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 36500, proteinX100: 850, fatX100: 360, carbsX100: 7300 });
});

test("переводы жиров и углеводов не принимают числа из строк о насыщенных жирах и сахаре", () => {
  const excluded = parseNutritionLabel(lines("100 g", "grasas saturadas 1,7 g", "acides gras saturés 2 g",
    "davon: Fett 2,1 g", "hidratos de carbono de los cuales azúcares 5 g",
    "glucides dont sucres 4 g", "Koolhydraten waarvan suikers 2 g"));
  assert.equal(excluded.nutrients.fatX100, null);
  assert.equal(excluded.nutrients.carbsX100, null);
  const totals = parseNutritionLabel(lines("100 g", "Grasas 6 g de las cuales saturadas 1,7 g",
    "Glucides 20 g dont sucres 4 g", "Eiwitten 2,8 g"));
  assert.deepEqual(totals.nutrients, { kcalX100: null, proteinX100: 280, fatX100: 600, carbsX100: 2000 });
});

test("перевод с другой высотой строки не забирает число из предыдущей строки", () => {
  const parsed = parseNutritionLabel(doc([
    word("100 g", 0.55, 0.1),
    { ...word("56 g", 0.55, 0.44), height: 0.061 },
    { ...word("Hidratos de carbono /", 0.086, 0.468, 0.192), height: 0.049 },
    { ...word("Carbohydrate", 0.287, 0.479, 0.14), height: 0.064 },
    { ...word("0,8 g", 0.543, 0.498, 0.065), height: 0.053 },
  ]));
  assert.equal(parsed.nutrients.carbsX100, 80);
});

test("подписи единиц слева подтверждают отдельную колонку справа", () => {
  const protein = word("7,5", 0.86, 0.18, 0.07);
  const pair = word("510/ 2130", 0.77, 0.56, 0.19);
  const marked = word("белков / (g) zülal (9):", 0.04, 0.18, 0.53);
  const tokens = [
    word("Пищевая ценность на 100 г", 0.04, 0.07, 0.48), marked, protein,
    word("*уров майлар yog lar (g) yaglar (9):", 0.04, 0.27, 0.67), word("31", 0.86, 0.27, 0.06),
    word("углеводов (g):", 0.04, 0.35, 0.37), word("50", 0.86, 0.35, 0.06),
    word("Энергетическая ценность", 0.04, 0.44, 0.40), word("enerji dayari (kkal/kDj):", 0.36, 0.56, 0.40), pair,
  ];
  assert.deepEqual(parseNutritionLabel(doc(tokens)).nutrients, { kcalX100: 51000, proteinX100: 750, fatX100: 3100, carbsX100: 5000 });
  const changed = (target: OcrToken, text: string) => parseNutritionLabel(doc(tokens.map((token) => token === target ? { ...token, text } : token)));
  assert.equal(changed(marked, "белков / (g) zülal (8):").nutrients.proteinX100, null);
  assert.equal(changed(pair, "510/ 250").nutrients.kcalX100, null);
});

test("склеенная подпись и перенос строки сохраняют напечатанные итоги перед подстроками", () => {
  const parsed = parseNutritionLabel(lines("Per 100 g: Calories 2366 k(568 kcalLipides / Fat:",
    "37 g (dont acides gras saturés / of which saturated fat: 13 g) Glucides/",
    "Carbohydrate: 48 g (dont sucres /of which sugars: 46 g) Protéines/Protein: 8 g•"));
  assert.deepEqual(parsed.nutrients, { kcalX100: 56800, proteinX100: 800, fatX100: 3700, carbsX100: 4800 });
});

test("Nutrition Facts связывает крупное число с подписью Calories по их печатным координатам", () => {
  const amount = { ...word("10", 0.710, 0.370, 0.16), height: 0.118 };
  const tokens = [
    word("Nutrition Facts", 0.12, 0.12, 0.54), word("Serv, size: 1 Tbsp (15mL)", 0.12, 0.26, 0.57),
    { ...word("Amount", 0.127, 0.340, 0.172), height: 0.058 },
    { ...word("per", 0.287, 0.355, 0.096), height: 0.045 },
    { ...word("serving", 0.370, 0.353, 0.194), height: 0.065 }, amount,
    { ...word("Calories", 0.125, 0.379, 0.370), height: 0.105 },
    word("Total Fat 0 g", 0.12, 0.59, 0.24), word("Total Carbohydrate 1 g", 0.12, 0.66, 0.38),
  ];
  const parsed = parseNutritionLabel(doc(tokens));
  assert.deepEqual(parsed.basis, { unit: "ML", amountX10: 150 });
  assert.equal(parsed.nutrients.kcalX100, 1000);
  assert.equal(parseNutritionLabel(doc([...tokens, { ...amount, text: "20", x: 0.87, width: 0.1 }])).nutrients.kcalX100, null);
});

test("пищевая ценность в 100 г и БЖУ в одном абзаце, включая слитные числа и тире", () => {
  // Transcribed layout from the user's screenshot; this checks parsing, not photo OCR accuracy.
  const parsed = parseNutritionLabel(lines("Пищевая и энергетическая ценность в 100 г продукта",
    "(среднее значение): белки-27,4г, жиры-1г, углеводы-4г, содержание соли-1,2г; калорийность:134,6 Ккал/570,8 кДж. Продукт готов к употреблению."));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 13460, proteinX100: 2740, fatX100: 100, carbsX100: 400 });
  const inline = parseNutritionLabel(lines("Пищевая ценность в 100г: белки 2,55г; жиры 1г; углеводы 10г; энергетическая ценность 59ккал."));
  assert.deepEqual(inline.basis, { unit: "G", amountX10: 1000 });
  assert.equal(inline.nutrients.proteinX100, 255);
  assert.equal(inline.nutrients.kcalX100, 5900);
});

test("горизонтальная этикетка: названия сверху, числа и проценты строкой ниже", () => {
  const parsed = parseNutritionLabel(doc([
    word("Пищевая ценность в 100 г продукта", 0.02, 0.02, 0.65),
    word("Углеводы", 0.2, 0.15, 0.12), word("Белки", 0.42, 0.15, 0.1),
    word("Жиры", 0.6, 0.15, 0.1), word("Энергетическая ценность", 0.76, 0.15, 0.23),
    word("(средние значения)", 0.01, 0.22, 0.16),
    word("77,5г", 0.21, 0.22, 0.08), word("21%", 0.32, 0.22, 0.06),
    word("1,3г", 0.43, 0.22, 0.06), word("17%", 0.52, 0.22, 0.06),
    word("1г", 0.62, 0.22, 0.04), word("1%", 0.7, 0.22, 0.04),
    word("1520кДж", 0.77, 0.22, 0.1), word("360ккал", 0.9, 0.22, 0.09),
  ]));
  assert.deepEqual(parsed.nutrients, { kcalX100: 36000, proteinX100: 130, fatX100: 100, carbsX100: 7750 });
});

test("масса нетто и значение белка 100 г не подменяют основу; её можно подтвердить вручную", () => {
  const document = lines("Масса нетто: 100 г", "Белки 100 г", "Жиры 0 г", "Углеводы 0 г", "40 ккал / 160 кДж");
  const unknown = parseNutritionLabel(document);
  assert.equal(unknown.basis, null);
  assert.equal(unknown.nutrients.kcalX100, null);
  const confirmed = parseNutritionLabel(document, { unit: "G", amountX10: 1000 });
  assert.equal(confirmed.nutrients.proteinX100, 10000);
  assert.equal(confirmed.nutrients.kcalX100, 4000);
  assert.equal(parseNutritionLabel(document, { unit: "G", amountX10: 0 }).basis, null);
});

test("упоминание бактерий в 1 г не становится основой пищевой ценности", () => {
  const quantity = "низмов в 1 г продукта, КОЕ, не менее";
  assert.equal(parseNutritionLabel(lines("Количество молочнокислых микроорганизмов", quantity, "Жиры 2,5 г")).basis, null);
  const parsed = parseNutritionLabel(lines(quantity, "Пищевая ценность в 100 г продукта", "Жиры 2,5 г"));
  assert.deepEqual(parsed.basisCandidates.map(({ basis }) => basis), [{ unit: "G", amountX10: 1000 }]);
  assert.equal(parsed.nutrients.fatX100, 250);
  assert.deepEqual(parseNutritionLabel(lines("Пищевая ценность в 1 г", "Белок 0,8 г")).basis, { unit: "G", amountX10: 10 });
});

test("буква O заменяет ноль только в заголовке известной таблицы", () => {
  assert.deepEqual(parseNutritionLabel(lines("Typical values", "PER10OML", "Protein 2.4 g")).basis, { unit: "ML", amountX10: 1000 });
  assert.equal(parseNutritionLabel(lines("Use PER10OML of water", "Protein 2.4 g")).basis, null);
  assert.equal(parseNutritionLabel(lines("Typical values", "PERZOOML", "Protein 2.4 g")).basis, null);
  assert.deepEqual(parseNutritionLabel(lines("Средна стойност за 100 гр продукт", "Protein 10 g")).basis, { unit: "G", amountX10: 1000 });
});

test("этикетка с числами над названиями не берет соседнюю массу нетто", () => {
  const parsed = parseNutritionLabel(doc([
    word("Пищевая ценность в 100 г", 0.14, 0.06, 0.48), word("Масса нетто", 0.79, 0.06, 0.17),
    word("6,5 г", 0.09, 0.17, 0.09), word("4,9 г", 0.27, 0.17, 0.09),
    word("22,6 г", 0.44, 0.17, 0.13), word("160", 0.65, 0.17, 0.07), word("250 г", 0.82, 0.17, 0.1),
    word("белки", 0.09, 0.23, 0.09), word("жиры", 0.27, 0.23, 0.09),
    word("углеводы", 0.44, 0.23, 0.13), word("ккал", 0.65, 0.23, 0.07),
  ]));
  assert.deepEqual(parsed.nutrients, { kcalX100: 16000, proteinX100: 650, fatX100: 490, carbsX100: 2260 });
});

test("родительный падеж и единицы в названиях строк", () => {
  const parsed = parseNutritionLabel(lines("Пищевая ценность в 100 г продукта", "белков (г): 7,5", "жиров (г): 31", "углеводов (г): 50", "510 ккал / 2130 кДж"));
  assert.deepEqual(parsed.nutrients, { kcalX100: 51000, proteinX100: 750, fatX100: 3100, carbsX100: 5000 });
});

test("кДж подтверждают напечатанные ккал с тем же округлением", () => {
  const readEnergy = (kcal: string) => {
    const label = lines("Nutritional Information / 100ml:", `Energy kj / kcal: 92kj / ${kcal}`);
    return parseNutritionLabel({ ...label, tokens: label.tokens.map((token) => token.text === kcal ? { ...token, confidence: 0.55 } : token) });
  };
  assert.equal(readEnergy("22kcal").nutrients.kcalX100, 2200);
  assert.equal(readEnergy("28kcal").nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("Nutritional Information / 100ml:", "Energy: 92kj")).nutrients.kcalX100, 2199);
  assert.equal(parseNutritionLabel(lines("На 100 г", "0 ккал / 250 кДж")).nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("На 100 мл", "0 ккал / 2 кДж")).nutrients.kcalX100, 0);
  assert.equal(parseNutritionLabel(lines("На 100 мл", "000 ккал")).nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("На 100 г", "Энергетическая ценность - 490 кал/ 2050 кДж")).nutrients.kcalX100, 49000);
  assert.equal(parseNutritionLabel(lines("На 100 г", "Энергетическая ценность - 90 кал/ 2050 кДж")).nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("На 100 г", "Энергетическая ценность 490 кал")).nutrients.kcalX100, null);
});

test("количество в заголовке основы не становится значением БЖУ", () => {
  const parsed = parseNutritionLabel(lines("Жиры на 100 г", "Белки 2 г"));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.equal(parsed.nutrients.fatX100, null);
  assert.equal(parsed.nutrients.proteinX100, 200);
});

test("остаток повреждённого числа перед граммами не принимается за целое значение", () => {
  const parsed = parseNutritionLabel(lines("TYPICAL VALUES PER 100g", "ENERGY (KCAL) 56kcal", "CARBOHYDRATE ) 3g"));
  assert.equal(parsed.nutrients.carbsX100, null);
  assert.equal(parsed.nutrients.kcalX100, 5600);
});

test("масса порции после названия продукта отделяет её данные от 100 г", () => {
  const label = lines("Пищевая ценность 100 г продукта", "Жиры - 67 г, белки - 0,3 г, углеводы - 3,0 г",
    "В порции майонеза массой 25 г содержится:", "Жиры 16,8 г");
  const parsed = parseNutritionLabel(label);
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, { kcalX100: null, proteinX100: 30, fatX100: 6700, carbsX100: 300 });
  const portion = parsed.basisCandidates.find(({ basis }) => basis.amountX10 === 250)!;
  assert.equal(parseNutritionLabel(label, portion.id).nutrients.fatX100, 1680);
});

test("процент в скобках после массы не скрывает колонку порции", () => {
  const parsed = parseNutritionLabel(doc([
    word("Per 16g(%*) Pack", 0.41, 0.05, 0.18), word("Per 100g", 0.7, 0.05, 0.14),
    word("Carbohydrate", 0.06, 0.16, 0.24), word("9.9g", 0.45, 0.16, 0.1), word("62.1g", 0.72, 0.16, 0.1),
  ]));
  assert.equal(parsed.basisCandidates.length, 2);
  assert.equal(parsed.nutrients.carbsX100, 6210);
});

test("слитное гпродукта распознаётся в заголовке основы", () => {
  const parsed = parseNutritionLabel(lines("Пищевая ценность", "100 гпродукта:", "899 ккал / 3764 кДж"));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.equal(parsed.nutrients.kcalX100, 89900);
  const repeatedBasis = parseNutritionLabel(lines("В 100 г продукта", "Белки 7,5 г", "Энергетическая ценность в 100 гпродукта 510 ккал"));
  assert.equal(repeatedBasis.basisCandidates.length, 1);
  assert.equal(repeatedBasis.nutrients.proteinX100, 750);
});

test("вторые ккал в той же строке не заменяют неуверенно прочитанные ккал основной колонки", () => {
  const label = lines("100g 250ml %", "341 kcal 59 kcal");
  const parsed = parseNutritionLabel({ ...label, tokens: label.tokens.map((token) => token.text === "341" ? { ...token, confidence: 0.5 } : token) });
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.equal(parsed.nutrients.kcalX100, null);
  const unreadable = parseNutritionLabel(lines("Пищевая ценность на 100 г", "ккал/ 250 кДж"));
  assert.equal(unreadable.nutrients.kcalX100, null);
});

test("Nutrition Facts: Calories без единицы, масса порции и Total Carb.", () => {
  const parsed = parseNutritionLabel(lines("Nutrition Facts", "8 servings per container", "Serving size 2/3 cup (55g)", "Amount per serving",
    "Calories 230", "Calories from Fat 72", "Total Fat 8g 10%", "Sat. Fat 1g 5%", "Total Carb. 37g 13%", "Protein 8g"));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 550 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 23000, proteinX100: 800, fatX100: 800, carbsX100: 3700 });
  assert.equal(parseNutritionLabel(lines("per 100g", "Calories 230")).nutrients.kcalX100, null);
  const multi = parseNutritionLabel(lines("Nutrition Facts", "Serving size 1 cup (55g)", "Per serving Per container", "Calories 230 460", "Total Fat 8g 16g"));
  assert.equal(multi.basis, null);
  assert.equal(multi.nutrients.kcalX100, null);
});

test("английская панель различает количество порций в упаковке и колонки на порцию и упаковку", () => {
  for (const countLines of [["dervings Per Container about 17"], ["17 Servings", "per container"]]) {
    const parsed = parseNutritionLabel(lines("Nutrition Facts", ...countLines, "Amount Per Serving", "Calories 45", "Total Carb 11g", "Protein 0g"));
    assert.deepEqual(parsed.basis, { unit: "PORTION", amountX10: 10 });
    assert.equal(parsed.nutrients.kcalX100, 4500);
    assert.equal(parsed.nutrients.carbsX100, 1100);
  }
  const multi = parseNutritionLabel(lines("Nutrition Facts", "Serving size (30 g)", "Per serving", "Per container", "Calories 140 420"));
  assert.equal(multi.basis, null);
});

test("раздельные колонки Nutrition Facts сохраняют только значения на порцию", () => {
  const tokens = [word("Nutrition Facts", 0.05, 0.05, 0.24), word("About 2.5 servings per container", 0.05, 0.13, 0.5),
    word("Serving size About 15 chips (28g)", 0.05, 0.21, 0.62), word("Per serving", 0.49, 0.29, 0.18),
    word("Per package", 0.73, 0.29, 0.19), word("Calories", 0.05, 0.37), word("160", 0.47, 0.37, 0.18), word("420", 0.71, 0.37, 0.18),
    word("Total Fat", 0.05, 0.45), word("10g", 0.45, 0.45, 0.06), word("13%", 0.59, 0.45, 0.06), word("27g", 0.70, 0.45, 0.06),
    word("Total Carb.", 0.05, 0.53), word("15g", 0.45, 0.53, 0.06), word("40g", 0.70, 0.53, 0.06),
    word("Protein", 0.05, 0.61), word("5g", 0.70, 0.61, 0.06)];
  const draft = parseNutritionLabel(doc(tokens));
  assert.deepEqual(draft.basis, { unit: "G", amountX10: 280 });
  assert.deepEqual(draft.nutrients, { kcalX100: 16000, proteinX100: null, fatX100: 1000, carbsX100: 1500 });
  const incompleteHeading = doc(tokens.filter(({ text }) => text !== "Per serving"));
  assert.equal(parseNutritionLabel(incompleteHeading).basis, null);
  const shifted = doc(tokens.map((token) => token.text === "27g" ? { ...token, x: 0.55 } : token));
  assert.equal(parseNutritionLabel(shifted).nutrients.fatX100, null);
});

test("Calories в обрезанной таблице связывается с напечатанной порцией и строками нутриентов", () => {
  const draft = parseNutritionLabel(lines("Amount per serving", "Calories 130", "Total Fat 5 g", "Total Carbohydrate 12 g", "Protein 8 g"));
  assert.deepEqual(draft.basis, { unit: "PORTION", amountX10: 10 });
  assert.equal(draft.nutrients.kcalX100, 13000);
  assert.equal(parseNutritionLabel(lines("На 100 г", "Calories 130", "Total Fat 5 g", "Protein 8 g")).nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("Amount per serving", "Calories 130", "Protein 8 g")).nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("Amount per serving", "Total Fat 5 g", "Protein 8 g", "Daily Value based on Calories 2000")).nutrients.kcalX100, null);
});

test("переводы одного заголовка не дублируют основу таблицы с одной колонкой чисел", () => {
  const tokens = [word("Durchschnittliche Nährwerte pro 100 ml", 0.08, 0.05, 0.60),
    word("Typical nutrition facts per 100 ml", 0.15, 0.12, 0.76), word("Energy", 0.08, 0.20),
    word("146 kJ", 0.60, 0.20, 0.12), word("35 kcal", 0.79, 0.20, 0.14),
    word("Fat", 0.08, 0.28), word("0,9 g", 0.79, 0.28, 0.14),
    word("Carbohydrates", 0.08, 0.36, 0.26), word("4,5 g", 0.79, 0.36, 0.14),
    word("Protein", 0.08, 0.44), word("2,1 g", 0.79, 0.44, 0.14)];
  const draft = parseNutritionLabel(doc(tokens));
  assert.deepEqual(draft.basis, { unit: "ML", amountX10: 1000 });
  assert.equal(draft.basisCandidates.length, 1);
  assert.deepEqual(draft.nutrients, { kcalX100: 3500, proteinX100: 210, fatX100: 90, carbsX100: 450 });
  const lineDraft = parseNutritionLabel({ ...doc(tokens), geometry: "LINE" });
  assert.deepEqual(lineDraft.basis, draft.basis);
  assert.equal(lineDraft.basisCandidates.length, 1);
  assert.deepEqual(lineDraft.nutrients, { kcalX100: 3500, proteinX100: null, fatX100: null, carbsX100: null });
  const separate = [word("Nährwerte / Nutrition information", 0.03, 0.04, 0.42),
    word("per 100 ml", 0.50, 0.12, 0.16), word("per 100 ml", 0.77, 0.12, 0.16), ...tokens.slice(2)];
  for (const ambiguous of [[...tokens, word("1,4 g", 0.54, 0.28, 0.12)], separate]) {
    for (const geometry of [undefined, "LINE"] as const) {
      const twoColumns = parseNutritionLabel({ ...doc(ambiguous), geometry });
      assert.equal(twoColumns.basis, null);
      assert.equal(twoColumns.basisCandidates.length, 2);
    }
  }
});

test("частично прочитанный заголовок соседней колонки сохраняет значения на 100 г", () => {
  const header = [word("Typical values", 0.05, 0.05, 0.22), word("Per", 0.53, 0.05, 0.06), word("Per 1/2", 0.75, 0.05, 0.13),
    word("As sold", 0.05, 0.12, 0.14), word("100g", 0.52, 0.12, 0.08), word("PACK", 0.76, 0.12, 0.10)];
  const body = [word("Energy kj", 0.05, 0.22, 0.17), word("1929", 0.53, 0.22, 0.07), word("1157", 0.77, 0.22, 0.08),
    word("Energy kcal", 0.05, 0.30, 0.20), word("466", 0.53, 0.30, 0.06), word("279", 0.77, 0.30, 0.08),
    word("Fat", 0.05, 0.38, 0.07), word("40.4g", 0.52, 0.38, 0.08), word("24.2g", 0.76, 0.38, 0.10),
    word("Carbohydrate", 0.05, 0.46, 0.22), word("1.0g", 0.52, 0.46, 0.08), word("0.6g", 0.76, 0.46, 0.10),
    word("Protein", 0.05, 0.54, 0.14), word("24.5g", 0.52, 0.54, 0.08), word("14.7g", 0.76, 0.54, 0.10)];
  const draft = parseNutritionLabel(doc([...header, ...body]));
  assert.equal(draft.basisCandidates.length, 1);
  assert.deepEqual(draft.nutrients, { kcalX100: 46600, proteinX100: 2450, fatX100: 4040, carbsX100: 100 });
  const withoutNeighbor = parseNutritionLabel(doc([...header.filter((token) => token.text !== "PACK"), ...body]));
  assert.equal(withoutNeighbor.nutrients.kcalX100, null);
  assert.equal(withoutNeighbor.nutrients.fatX100, null);
  const uncalibrated = parseNutritionLabel(doc([...header, ...body.filter((token) => token.y <= 0.38)]));
  assert.equal(uncalibrated.nutrients.fatX100, null);
});

test("пары кДж и ккал над подтверждёнными колонками читаются при склеенной подписи энергии", () => {
  const tokens = [word("Nutrition Declaration", 0.05, 0.05, 0.28), word("Per 100g", 0.42, 0.05, 0.17), word("Per biscuit", 0.74, 0.05, 0.17),
    word("EvépεaEnergy", 0.05, 0.14, 0.25), word("1607kJ/381kcal", 0.41, 0.14, 0.19), word("201kJ/48kcal", 0.73, 0.14, 0.19),
    word("Fat", 0.05, 0.23, 0.08), word("10g", 0.47, 0.23, 0.07), word("1.3g", 0.78, 0.23, 0.08),
    word("Carbohydrate", 0.05, 0.32, 0.21), word("69g", 0.47, 0.32, 0.07), word("8.6g", 0.78, 0.32, 0.08)];
  const draft = parseNutritionLabel(doc(tokens));
  assert.equal(draft.nutrients.kcalX100, 38100);
  assert.equal(draft.nutrients.carbsX100, 6900);
  const singleUnit = tokens.map((token) => token.text === "201kJ/48kcal" ? { ...token, text: "48kcal" } : token);
  assert.equal(parseNutritionLabel(doc(singleUnit)).nutrients.kcalX100, null);
});

test("размер порции на Nutrition Facts задаёт основу и запятая после калорий разделяет поля", () => {
  const document = lines("Nutrition Facts Servings: about 3.5,", "Serv. size: 23 pieces (30g), Amount Per", "Calories 140, Total Fat 6g, Total Carb. 23g, Protein <1g");
  const parsed = parseNutritionLabel(document);
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 300 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 14000, fatX100: 600, carbsX100: 2300, proteinX100: null });
  assert.equal(parseNutritionLabel(lines("Serv. size: 23 pieces (30g)", "Fat 6g")).basis, null);
  assert.equal(parseNutritionLabel(lines("Nutrition Facts", "Serving size (30g)", "Calories 12,3,4")).nutrients.kcalX100, null);
});

test("неуверенно прочитанная масса порции сохраняет основу на порцию без выдуманных мл", () => {
  const document = doc([
    word("Nutrition Facts", 0.1, 0.05, 0.45), word("Serving size 1 tbsp", 0.1, 0.13, 0.52),
    word("(415ml)", 0.71, 0.13, 0.15, 0.18), word("Amount per serving", 0.1, 0.23, 0.42),
    word("alories", 0.1, 0.34, 0.22), word("15", 0.74, 0.34, 0.06), word("Protein 1g", 0.1, 0.47, 0.48),
  ]);
  const parsed = parseNutritionLabel(document);
  assert.deepEqual(parsed.basis, { unit: "PORTION", amountX10: 10 });
  assert.equal(parsed.nutrients.kcalX100, 1500);
  assert.equal(parsed.nutrients.proteinX100, 100);
});

test("похожие символы основы OCR разрешены только в подходящем заголовке", () => {
  for (const heading of ["Average content per 100mi", "Nutrition Per 100m!"]) {
    const parsed = parseNutritionLabel(lines(heading, "Energy 27 kcal", "Carbohydrates 6.5g", "Fat 09"));
    assert.deepEqual(parsed.basis, { unit: "ML", amountX10: 1000 });
    assert.equal(parsed.nutrients.kcalX100, 2700);
    assert.equal(parsed.nutrients.carbsX100, 650);
    assert.equal(parsed.nutrients.fatX100, null);
  }
  assert.equal(parseNutritionLabel(lines("Storage 100mi", "Energy 27 kcal")).basis, null);
  const parsed = parseNutritionLabel(lines("NUTRITION Рег 100g: Energy/Energie/", "Energeticka hodnota 274kJ/65kcal . Fat/"));
  assert.equal(parsed.basis?.amountX10, 1000);
  assert.equal(parsed.nutrients.kcalX100, 6500);
  assert.equal(parseNutritionLabel(lines("Рег 100g", "Energy 65kcal")).basis, null);
});

test("основа на строке ккал и родительный падеж в русской маркировке сметаны", () => {
  const parsed = parseNutritionLabel(lines("ценность на 100 г: 117 ккал/484 кДж. Коли И", "жира 10,0 г; белка 2,8 г."));
  assert.deepEqual(parsed.nutrients, { kcalX100: 11700, fatX100: 1000, carbsX100: null, proteinX100: 280 });
  assert.equal(parseNutritionLabel(lines("Массовая доля жира 10,0 г", "Пищевая ценность на 100 г")).nutrients.fatX100, null);
});

test("в абзаце температура и сроки хранения не принимаются за калории", () => {
  const parsed = parseNutritionLabel(lines("Пищевая ценность в 100 г: белки 0,5г, жиры 0г, углеводы 9,5г.",
    "Энергетическая ценность: 40 ккал. Хранить от +2 до +25 градусов. Срок 12 месяцев."));
  assert.equal(parsed.nutrients.kcalX100, 4000);
  assert.equal(parsed.nutrients.carbsX100, 950);
  assert.equal(parseNutritionLabel(lines("на 100 г", "Ккал: 40")).nutrients.kcalX100, 4000);
});

test("английская таблица на 100 мл и перевод только явно указанных кДж", () => {
  const parsed = parseNutritionLabel(lines("per 100 ml", "Energy 418.4 kJ", "Protein 2 g", "Fat 0.25 g", "Carbohydrates 12 g"));
  assert.deepEqual(parsed.basis, { unit: "ML", amountX10: 1000 });
  assert.equal(parsed.nutrients.kcalX100, 10000);
  assert.equal(parsed.nutrients.fatX100, 25);
  assert.ok(parsed.warnings.some((warning) => warning.includes("кДж")));
});

test("парные кДж/ккал с единицами в заголовке сохраняют калории производителя", () => {
  for (const row of ["Energy kJ/kcal 418/100", "Энергетическая ценность, ккал/кДж 100 / 418", "Energy 418 kJ / 100 kcal"]) {
    assert.equal(parseNutritionLabel(lines("на 100 г", row)).nutrients.kcalX100, 10000, row);
  }
});

test("число на следующей строке привязано к нутриенту; заголовок основы не становится значением", () => {
  assert.equal(parseNutritionLabel(lines("на 100 г", "Белки", "2,55 г")).nutrients.proteinX100, 255);
  assert.equal(parseNutritionLabel(lines("Белки", "на 100 г")).nutrients.proteinX100, null);
});

test("две колонки: выбрана колонка на 100 г, ручной выбор порции меняет весь набор", () => {
  const tokens = [word("на 100 г", 0.44, 0.02), word("на порцию 30 г", 0.72, 0.02, 0.25)];
  for (const [index, [label, full, portion]] of [
    ["Калорийность", "300 ккал", "90 ккал"], ["Белки", "10 г", "3 г"], ["Жиры", "5 г", "1,5 г"], ["Углеводы", "50 г", "15 г"],
  ].entries()) tokens.push(word(label!, 0.03, 0.15 + index * 0.1, 0.3), word(full!, 0.46, 0.15 + index * 0.1), word(portion!, 0.75, 0.15 + index * 0.1));
  const document = doc(tokens);
  const parsed = parseNutritionLabel(document);
  assert.equal(parsed.nutrients.proteinX100, 1000);
  assert.equal(parsed.nutrients.kcalX100, 30000);
  const portion = parsed.basisCandidates.find((item) => item.label.includes("порцию"))!;
  const selected = parseNutritionLabel(document, portion.id);
  assert.deepEqual(selected.basis, { unit: "G", amountX10: 300 });
  assert.equal(selected.nutrients.proteinX100, 300);
  assert.equal(selected.nutrients.kcalX100, 9000);
});

test("перенос заголовка Per portion сохраняет колонки на 100 мл и на порцию", () => {
  const document = doc([
    word("Per 100 ml", 0.33, 0.10, 0.17), word("Per", 0.65, 0.10, 0.045), word("%* per", 0.80, 0.10, 0.145),
    word("Prepared", 0.35, 0.15, 0.13), word("portion**", 0.59, 0.15, 0.14), word("portion**", 0.79, 0.15, 0.145),
    word("Energy", 0.09, 0.25, 0.10), word("82 kJ / 20 kcal", 0.33, 0.25, 0.15), word("185 kJ / 45 kcal", 0.57, 0.25, 0.155),
    word("Fat", 0.09, 0.35, 0.07), word("<0.5 g", 0.37, 0.35, 0.095), word("0.7 g", 0.64, 0.35, 0.082),
    word("Protein", 0.09, 0.45, 0.095), word("0.8 g", 0.37, 0.45, 0.095), word("1.8 g", 0.64, 0.45, 0.082),
  ]);
  const parsed = parseNutritionLabel(document);
  assert.deepEqual(parsed.basis, { unit: "ML", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 2000, proteinX100: 80, fatX100: null, carbsX100: null });
  const portion = parsed.basisCandidates.find((candidate) => candidate.basis.unit === "PORTION")!;
  assert.deepEqual(parseNutritionLabel(document, portion.id).nutrients, { kcalX100: 4500, proteinX100: 180, fatX100: 70, carbsX100: null });
});

test("per cup с массой отделяет порцию от 100 г, включая вынесенную строку ккал", () => {
  const document = doc([
    word("per 100g", 0.45, 0.12), word("per cup (150 g)", 0.69, 0.12, 0.22),
    word("Energy", 0.03, 0.25), word("309 kJ", 0.47, 0.25), word("467 kJ", 0.77, 0.25),
    word("(74 kcal)", 0.45, 0.32), word("(111 kcal)", 0.75, 0.32), word("brand", 0.92, 0.32, 0.07),
    word("Fat", 0.03, 0.40), word("1.6g(2%)", 0.47, 0.40), word("2.5g(3%)", 0.77, 0.40),
  ]);
  const parsed = parseNutritionLabel(document);
  assert.equal(parsed.nutrients.kcalX100, 7400);
  assert.equal(parsed.nutrients.fatX100, 160);
  const serving = parsed.basisCandidates.find(({ basis }) => basis.amountX10 === 1500)!;
  const portion = parseNutritionLabel(document, serving.id);
  assert.equal(portion.nutrients.kcalX100, 11100);
  assert.equal(portion.nutrients.fatX100, 250);
});

test("Amount Per Serving повторяет соседний заголовок с измеренной порцией", () => {
  const document = doc([
    word("Nutrition Facts", 0.08, 0.02, 0.36), word("Per 1/2 cup (110 g)", 0.08, 0.08, 0.36),
    word("Amount Per Serving", 0.08, 0.14, 0.34), word("Calories 260", 0.08, 0.21, 0.36),
  ]);
  const parsed = parseNutritionLabel(document);
  assert.deepEqual(parsed.basisCandidates.map(({ basis }) => basis), [{ unit: "G", amountX10: 1100 }]);
  assert.equal(parsed.nutrients.kcalX100, 26000);
});

test("перевод заголовка и почти целая единица ккал сохраняют напечатанное число", () => {
  const bilingual = parseNutritionLabel(lines("per 100g", "Energy value / Brennwert 1887 kJ", "Valeur énergétique 449 kcal"));
  assert.equal(bilingual.nutrients.kcalX100, 44900);
  assert.equal(parseNutritionLabel(lines("per 100g", "Energy 1811 kJ / 429 KCA")).nutrients.kcalX100, 42900);
  assert.equal(parseNutritionLabel(lines("per 100g", "Energy 1811 kJ / 50 KCA")).nutrients.kcalX100, null);
  assert.equal(parseNutritionLabel(lines("per 100g", "Energy 429 KCA")).nutrients.kcalX100, null);
});

test("итог углеводов читается перед явной строкой сахаров внутри той же фразы", () => {
  const english = parseNutritionLabel(lines("Per 100 g", "Carbohydrate: 48 g (dont sucres / of which sugars: 46 g)"));
  assert.equal(english.nutrients.carbsX100, 4800);
  const russian = parseNutritionLabel(lines("Пищевая ценность 100 г", "Белки - 8,0 г, углеводы - 56,0 г, в т. ч. сахарозы - 43,5 г"));
  assert.equal(russian.nutrients.carbsX100, 5600);
  const limits = parseNutritionLabel(lines("Per 100 g", "Carbohydrate <0.5 g (of which sugars: 0.4 g)", "Fat of which saturates 1.7 g"));
  assert.equal(limits.nutrients.carbsX100, null);
  assert.equal(limits.nutrients.fatX100, null);
  assert.equal(parseNutritionLabel(lines("Per 100 g", "Carbohydrate of which sugars", "0.4 g")).nutrients.carbsX100, null);
});

test("колонка serving (180 g) остаётся отдельной и напечатанные ккал имеют приоритет над кДж", () => {
  const parsed = parseNutritionLabel(doc([
    word("100g", 0.58, 0.10, 0.10), word("serving (180 g)", 0.80, 0.10, 0.18),
    word("Energy", 0.1, 0.22), word("1168 kJ", 0.56, 0.22), word("2102 kJ", 0.80, 0.22),
    word("280 kcal", 0.56, 0.30), word("504 kcal —", 0.80, 0.30),
    word("Fat", 0.1, 0.40), word("31 g", 0.81, 0.40), word("Protein", 0.1, 0.50), word("19 g", 0.81, 0.50),
  ]));
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, { kcalX100: 28000, fatX100: null, carbsX100: null, proteinX100: null });
});

test("порция и энергия на 100 г принадлежат разным секциям даже при несовпадающих колонках", () => {
  for (const heading of ["в 1 порции", "в 1порции"]) {
    const document = doc([
      word("Пищевая ценность:", 0.1, 0.2, 0.28), word(heading, 0.49, 0.2, 0.17, 0.45),
      word("Белки", 0.1, 0.3), word("12г", 0.65, 0.3),
      word("Энергетическая ценность на 100 г продукта:", 0.1, 0.5, 0.64),
      word("кДж / ккал", 0.1, 0.6, 0.2), word("1624 / 387,9", 0.73, 0.6, 0.25),
      word("Витаминный состав: в 1 порции", 0.1, 0.7, 0.6), word("Витамин С 21,9 мг", 0.1, 0.8, 0.5),
    ]);
    const parsed = parseNutritionLabel(document);
    assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
    assert.deepEqual(parsed.nutrients, { kcalX100: 38790, proteinX100: null, fatX100: null, carbsX100: null });
    assert.equal(parsed.basisCandidates.length, 2);
    const portion = parsed.basisCandidates.find((candidate) => candidate.basis.unit === "PORTION")!;
    const selected = parseNutritionLabel(document, portion.id);
    assert.equal(selected.nutrients.proteinX100, 1200);
    assert.equal(selected.nutrients.kcalX100, null);
  }
});

test("сноска о суточном потреблении не становится калорийностью продукта", () => {
  const footnotes = [
    ["of Не sor ofan wor adult (8400 kJ / 2000 kcal)"],
    ["* Reference Intake of an average adult", "(8400 kJ / 2000 kcal)"],
    ["* Daily Value tells you how much 2000 kcal a day"],
    ["Рекомендуемая суточная норма: 2000 ккал"],
  ];
  for (const footnote of footnotes) {
    const draft = parseNutritionLabel(lines("per 100 ml", "Energy 82 kJ / 20 kcal", ...footnote));
    assert.equal(draft.nutrients.kcalX100, 2000, footnote.join(" "));
    const unreadable = parseNutritionLabel(lines("per 100 ml", "Energy", ...footnote));
    assert.equal(unreadable.nutrients.kcalX100, null, footnote.join(" "));
    assert.equal(unreadable.evidence.kcalX100, undefined);
  }
  const dailyValueHeading = parseNutritionLabel(lines("Nutrition Facts", "per serving", "Calories 120 | % Daily Value"));
  assert.equal(dailyValueHeading.nutrients.kcalX100, 12000);
});

test("жиры 70 г на продолжении повреждённой сноски не становятся данными продукта", () => {
  const parsed = parseNutritionLabel(lines("Per 100g", "Energy 483 kcal", "Reference —", "Fat 70g Satur —", "20g Sugars 90g Salt 6g"));
  assert.equal(parsed.nutrients.kcalX100, 48300);
  assert.equal(parsed.nutrients.fatX100, null);
});

test("сахар и насыщенные жиры не заменяют общие углеводы и жиры", () => {
  const parsed = parseNutritionLabel(lines("на 100 г", "Белки 2 г", "Насыщенные жиры 3 г", "Сахара 15 г"));
  assert.equal(parsed.nutrients.proteinX100, 200);
  assert.equal(parsed.nutrients.fatX100, null);
  assert.equal(parsed.nutrients.carbsX100, null);
  for (const row of ["Trans fat 3 g", "Транс жиры 3 г", "Fatty acids 3 g", "Трансжиры 3 г"]) {
    assert.equal(parseNutritionLabel(lines("на 100 г", row)).nutrients.fatX100, null, row);
  }
});

test("повреждённое OCR название Total Fat оставляет насыщенный жир отдельным", () => {
  const withoutUnit = parseNutritionLabel(lines("Nutrition Facts", "Amount per serving", "Tota! Fat 159 19%", "rated Fat 2g 10%", "s Fat Og"));
  assert.equal(withoutUnit.nutrients.fatX100, null);
  assert.equal(parseNutritionLabel(lines("Nutrition Facts", "Amount per serving", "Tota! Fat 15g 19%", "rated Fat 2g 10%"))
    .nutrients.fatX100, 1500);
});

test("неоднозначные колонки, низкая уверенность, пределы и неизвестные единицы не выдумывают числа", () => {
  const ambiguous = parseNutritionLabel(doc([word("на 100 г", 0.3, 0.02), word("на 100 мл", 0.7, 0.02), word("Белки 10 г", 0.3, 0.2)]));
  assert.equal(ambiguous.basis, null);
  assert.equal(ambiguous.nutrients.proteinX100, null);
  const parsed = parseNutritionLabel(lines("на 100 г", "Белки менее 0,1 г", "Жиры <0,25 г", "Углеводы 15 %", "Energy 300"));
  assert.deepEqual(parsed.nutrients, { kcalX100: null, proteinX100: null, fatX100: null, carbsX100: null });
  const low = parseNutritionLabel(doc([word("на 100 г", 0.2, 0.02), word("Белки", 0.02, 0.2), word("10 г", 0.4, 0.2, 0.1, 0.2)]));
  assert.equal(low.nutrients.proteinX100, null);
});

test("числа точнее сотых, отрицательные значения и конфликтующие строки остаются пустыми", () => {
  const parsed = parseNutritionLabel(lines("на 100 г", "Белки 1,255 г", "Жиры -2 г", "Углеводы 10 г", "Углеводы 20 г"));
  assert.equal(parsed.nutrients.proteinX100, null);
  assert.equal(parsed.nutrients.fatX100, null);
  assert.equal(parsed.nutrients.carbsX100, null);
  assert.equal(parseNutritionLabel(lines("на 100 г", "Жиры -   2 г")).nutrients.fatX100, null);
});

test("расхождение 4/9/4 диагностическое; отсутствующие калории не достраиваются", () => {
  const parsed = parseNutritionLabel(lines("на 100 г", "Калорийность 500 ккал", "Белки 1 г", "Жиры 1 г", "Углеводы 1 г"));
  assert.equal(parsed.nutrients.kcalX100, 50000);
  assert.ok(parsed.warnings.some((warning) => warning.includes("отличаются")));
  assert.equal(parseNutritionLabel(lines("на 100 г", "Белки 1 г", "Жиры 1 г", "Углеводы 1 г")).nutrients.kcalX100, null);
});

test("native output проверяется; отмена до и после OCR не публикует черновик", async () => {
  assert.throws(() => readOcrDocument({ tokens: [] }), /OCR_RESULT_INVALID/u);
  assert.throws(() => readOcrDocument(doc([word("x", -1, 0)])), /OCR_RESULT_INVALID/u);
  const controller = new AbortController(); controller.abort();
  let calls = 0;
  await assert.rejects(scanNutritionLabel({ recognize: async () => { calls++; return lines("на 100 г"); } }, "fixture", controller.signal), /OCR_CANCELLED/u);
  assert.equal(calls, 0);
  const during = new AbortController();
  await assert.rejects(scanNutritionLabel({ recognize: async () => { during.abort(); return lines("на 100 г"); } }, "fixture", during.signal), /OCR_CANCELLED/u);
});

test("второй режим OCR дополняет согласованный результат и отвергает конфликт", async () => {
  const first = lines("в 100 г", "Калорийность 160 ккал");
  const better = lines("в 100 г", "Калорийность 160 ккал", "Белки 6,5 г", "Жиры 4,9 г", "Углеводы 22,6 г");
  const conflict = lines("в 100 г", "Калорийность 180 ккал", "Белки 6,5 г", "Жиры 4,9 г", "Углеводы 22,6 г");
  const scan = (alternate: OcrDocument) => scanNutritionLabel({ recognize: async (_, __, options) => options ? alternate : first },
    "fixture", new AbortController().signal);
  assert.equal((await scan(better)).draft.nutrients.proteinX100, 650);
  assert.equal((await scan(conflict)).document, first);
});

test("согласованные поля одной порции дополняются, когда вес читается только в одном режиме OCR", async () => {
  const sparse = lines("Nutrition Facts", "Serving size 1 tbsp (15ml)", "Amount per serving", "Total Carbohydrate 1g");
  const block = lines("Nutrition Facts", "Serving size 1 tbsp (151)", "Amount per serving", "Calories { 0", "Total Fat 0g", "Total Carbohydrate 1g");
  const result = await scanNutritionLabel({ recognize: async (_, __, options) => options ? block : sparse }, "fixture", new AbortController().signal);
  assert.deepEqual(result.draft.basis, { unit: "PORTION", amountX10: 10 });
  assert.deepEqual(result.draft.nutrients, { kcalX100: null, proteinX100: null, fatX100: 0, carbsX100: 100 });
});

test("тайм-аут повторного чтения оставляет исходный черновик, отмена прерывает сканирование", async () => {
  const first = lines("в 100 г", "Калорийность 160 ккал");
  const retries: { signal: AbortSignal; layout: string; timeoutMs: number }[] = [];
  const scan = (controller: AbortController, abortDuringRetry: boolean) => scanNutritionLabel({
    async recognize(_, signal, options) {
      if (options === undefined) return first;
      retries.push({ signal, ...options });
      if (abortDuringRetry) controller.abort();
      throw new Error("OCR_TIMEOUT");
    },
  }, "fixture", controller.signal);
  const timedOut = new AbortController();
  assert.equal((await scan(timedOut, false)).document, first);
  await assert.rejects(scan(new AbortController(), true), /OCR_CANCELLED/u);
  assert.equal(retries.length, 2);
  assert.equal(retries[0]!.signal, timedOut.signal);
  assert.ok(retries.every(({ layout, timeoutMs }) => layout === "BLOCK" && timeoutMs >= 500 && timeoutMs <= 4000));
});
