import { test } from "node:test";
import assert from "node:assert/strict";
import { applyLocatedNumericCells, applyNumericCells, planLocatedNumericCells, planNumericCells } from "../apps/mobile/scripts/nutrition-ocr-cells.ts";
import { mergePaddleDraft, parsePaddleConsensus } from "../apps/mobile/scripts/nutrition-ocr-consensus.ts";
import { alignPaddleText, quarterTurnText } from "../apps/mobile/scripts/nutrition-ocr-geometry.ts";
import type { OcrDocument, OcrToken } from "../apps/mobile/src/features/nutrition/domain/NutritionLabel.ts";
import { parseNutritionLabel } from "../apps/mobile/src/features/nutrition/domain/ParseNutritionLabel.ts";

const word = (text: string, x: number, y: number, width = 0.045): OcrToken => ({ text, x, y, width, height: 0.055, confidence: 0.95 });
const horizontal: OcrDocument = { width: 900, height: 270, engine: "test", tokens: [
  word("Пищевая ценность в 100 г", 0.12, 0.2, 0.45), word("Масса нетто 250 г", 0.68, 0.2, 0.26),
  word("65749", 0.105, 0.43, 0.285), word("22655", 0.44, 0.43, 0.12), word("160", 0.63, 0.43), word("250", 0.8, 0.43),
  word("белки", 0.13, 0.54), word("жиры", 0.29, 0.54), word("углеводы", 0.45, 0.54, 0.09), word("ккал", 0.63, 0.54),
] };

test("cell rereading requires the same reference and the same number in both passes", () => {
  const header = word("Nutrition information per 100 g", 0.05, 0.10, 0.48);
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [header,
    word("Protein", 0.05, 0.32, 0.15), word("2,45 g", 0.66, 0.32, 0.14)] };
  const draft = parseNutritionLabel({ ...horizontal, tokens: [header] });
  const cells = planLocatedNumericCells(paddle, draft);
  assert.equal(cells.length, 1);
  assert.equal(cells[0]?.expected, 245);
  assert.equal(cells[0]?.key, "proteinX100");
  const read = (unrestricted: string, constrained: string) => applyLocatedNumericCells(draft, cells, [
    { key: "proteinX100", unrestricted, constrained, confidence: 0.95 },
  ]);
  assert.equal(read("2,45g", "2.45").nutrients.proteinX100, 245);
  assert.equal(read("2.46g", "2.46"), draft);
  assert.equal(read("<2.45g", "2.45"), draft);
  assert.equal(read("2.45g", "2.4"), draft);
  const withPadding = (unrestricted: string, constrained: string) => applyLocatedNumericCells(draft, cells, [
    { key: "proteinX100", unrestricted, constrained, confidence: 0.91, variant: "rectangle" },
    { key: "proteinX100", unrestricted: "2.45", constrained: "2.45", confidence: 0.88, variant: "padded" },
  ]);
  assert.equal(withPadding("2.4S", "2.45").nutrients.proteinX100, 245);
  assert.equal(withPadding("2.46", "2.46"), draft);
  assert.equal(withPadding("<2.45", "<2.45"), draft);
  const isolated = { key: "proteinX100", unrestricted: "2.45", constrained: "2.45", confidence: 0.91, variant: "isolated" } as const;
  assert.equal(applyLocatedNumericCells(draft, cells, [isolated]).nutrients.proteinX100, 245);
  assert.equal(applyLocatedNumericCells(draft, cells, [
    { ...isolated, unrestricted: "2.46", constrained: "2.46", variant: "padded" }, isolated,
  ]), draft);
  assert.deepEqual(planLocatedNumericCells(paddle, { ...draft, basis: { unit: "ML", amountX10: 1000 } }), []);
});

test("rereading a vertical panel maps its selected number cells back to the source pixels", () => {
  const heading = word("Nutrition information per 100 g", 0.05, 0.10, 0.56);
  const tokens = [heading, word("Total Fat", 0.05, 0.32, 0.16), word("2,3 g", 0.68, 0.32, 0.16),
    word("Węglowodany", 0.05, 0.46, 0.22), word("72 g", 0.68, 0.46, 0.16),
    word("Białko", 0.05, 0.60, 0.17), word("7,4 g", 0.68, 0.60, 0.16)];
  const table: OcrDocument = { width: 1400, height: 920, engine: "test", tokens };
  const draft = parseNutritionLabel({ ...table, tokens: [heading] });
  const ordinary = planLocatedNumericCells(table, draft);
  const turned = planLocatedNumericCells(quarterTurnText(table, 90), draft);
  assert.equal(turned.length, 3);
  const cell = turned.find(({ key }) => key === "carbsX100");
  const original = ordinary.find(({ key }) => key === "carbsX100");
  assert.ok(cell && original);
  assert.equal(cell.rotation, 270);
  assert.equal(cell.expected, 7200);
  assert.ok(Math.abs(cell.left - (1 - original.bottom)) < 1e-8);
  assert.ok(Math.abs(cell.top - original.left) < 1e-8);
  const padded = [{ key: "carbsX100", unrestricted: "72 |", constrained: "72", confidence: 0.92, variant: "padded" }] as const;
  assert.equal(applyLocatedNumericCells(draft, [cell], padded).nutrients.carbsX100, 7200);
  assert.equal(applyLocatedNumericCells(draft, [original], padded), draft);
  assert.equal(applyLocatedNumericCells(draft, [cell], [{ ...padded[0], unrestricted: "72 1" }]), draft);
});

test("Paddle text corners align nutrient names and values without editing the OCR text", () => {
  const makeTiltedBox = (text: string, x: number, rowY: number) => {
    const width = 0.16;
    const height = 0.035;
    const slope = 0.08;
    const y = rowY + x * slope;
    const right = x + width;
    return { ...word(text, x, y, width), height: height + width * slope,
      quad: [[x, y], [right, rowY + right * slope], [right, rowY + right * slope + height], [x, y + height]] };
  };
  const tokens = [makeTiltedBox("На 100 г", 0.06, 0.1), makeTiltedBox("Белки", 0.08, 0.3),
    makeTiltedBox("7,3 г", 0.68, 0.3), makeTiltedBox("Жиры", 0.08, 0.43), makeTiltedBox("2,1 г", 0.68, 0.43)];
  const document: OcrDocument = { width: 1000, height: 1000, engine: "test", tokens };
  const aligned = alignPaddleText(document);
  assert.ok(aligned.angle !== undefined && aligned.angle > 4);
  assert.deepEqual(aligned.document.tokens.map(({ text, confidence }) => [text, confidence]), tokens.map(({ text, confidence }) => [text, confidence]));
  assert.equal(parseNutritionLabel(aligned.document).nutrients.proteinX100, 730);
  assert.equal(parseNutritionLabel(aligned.document).nutrients.fatX100, 210);
  assert.equal(alignPaddleText(horizontal).document, horizontal);
});

test("horizontal cells use padded word coordinates without net weight or known calories", () => {
  const draft = parseNutritionLabel(horizontal);
  assert.equal(draft.nutrients.kcalX100, 16000);
  const cells = planNumericCells(horizontal, draft);
  assert.deepEqual(cells.map(({ key }) => key), ["proteinX100", "fatX100", "carbsX100"]);
  assert.ok(cells[0]!.right <= cells[1]!.left && cells[1]!.right <= cells[2]!.left);
  assert.ok(cells.every(({ right, bottom }) => right < 0.8 && bottom <= 0.54));
  for (const document of [
    { ...horizontal, geometry: "LINE" as const },
    { ...horizontal, tokens: [...horizontal.tokens, word("На порцию", 0.4, 0.8, 0.15)] },
    { ...horizontal, tokens: [...horizontal.tokens, word("19", 0.4, 0.61)] },
  ]) assert.deepEqual(planNumericCells(document, parseNutritionLabel(document)), []);
});

test("isolated reads agree on exact decimals and reject limits, competing values and unverified units", () => {
  const draft = parseNutritionLabel(horizontal);
  const cells = planNumericCells(horizontal, draft);
  const [protein] = cells;
  assert.ok(protein);
  for (const [raw, constrained] of [["< 6,55 г", "6,55г"], ["6,55 г 16 г", "6,55г"], ["6,55", "6.55"], ["6,55 мг", "6,55г"], ["6,5 г", "6.55г"]] as const) {
    const result = applyNumericCells(draft, [protein], [{ key: protein.key, unrestricted: raw, constrained, confidence: 0.95 }]);
    assert.equal(result.nutrients.proteinX100, null, raw);
  }
  const result = applyNumericCells(draft, [protein], [{ key: protein.key, unrestricted: "6,55 г", constrained: "6.55г", confidence: 0.95 }]);
  assert.equal(result.nutrients.proteinX100, 655);
  assert.equal(result.nutrients.kcalX100, 16000);
});

test("line mode parses same-line text and declines mixed bases and adjacent-cell guesses", () => {
  const tokens = [word("Пищевая ценность на 100 г", 0.1, 0.1, 0.6), word("Калорийность: 134,6 ккал", 0.1, 0.2, 0.6),
    word("Белки: 27,4 г", 0.1, 0.3, 0.6), word("Жиры", 0.1, 0.4), word("1 г", 0.3, 0.41), word("Углеводы: <0,1 г", 0.1, 0.5, 0.6)];
  const document: OcrDocument = { ...horizontal, tokens, geometry: "LINE" };
  assert.deepEqual(parseNutritionLabel(document).nutrients, { kcalX100: 13460, proteinX100: 2740, fatX100: null, carbsX100: null });
  const ambiguous = parseNutritionLabel({ ...document, tokens: [...tokens, word("на порцию (30 г)", 0.1, 0.6, 0.6)] });
  assert.equal(ambiguous.basis, null);
  assert.ok(Object.values(ambiguous.nutrients).every((value) => value === null));
});

test("Paddle supplements missing Fast fields only when the amount and exact values agree", () => {
  const fast = parseNutritionLabel(horizontal);
  const line = { ...fast, nutrients: { kcalX100: 18000, proteinX100: 655, fatX100: 200, carbsX100: 0 } };
  const coordinates = { ...line, nutrients: { ...line.nutrients, fatX100: 201 } };
  const otherBasis = { ...coordinates, basis: { unit: "G", amountX10: 300 } as const };
  assert.equal(mergePaddleDraft(fast, line, [otherBasis]), fast);
  assert.deepEqual(mergePaddleDraft(fast, line, [coordinates])?.nutrients, {
    kcalX100: 16000, proteinX100: 655, fatX100: null, carbsX100: 0,
  });
  assert.deepEqual(mergePaddleDraft(undefined, line, [coordinates])?.nutrients, {
    kcalX100: 18000, proteinX100: 655, fatX100: null, carbsX100: 0,
  });
});

test("horizontal panel uses both engines and rejects shifted, inconsistent or ambiguous numeric cells", () => {
  const fast = parseNutritionLabel(horizontal);
  const [heading, net, , , , , ...labels] = horizontal.tokens;
  const cells = [word("6,5г", 0.13, 0.43), word("4,9г", 0.29, 0.43), word("22,6г", 0.46, 0.43), word("160", 0.63, 0.43)];
  const paddle: OcrDocument = { ...horizontal, engine: "paddle", geometry: "LINE", tokens: [heading!, net!, ...cells, ...labels] };
  const result = parsePaddleConsensus(fast, paddle, horizontal);
  assert.deepEqual(result?.nutrients, { kcalX100: 16000, proteinX100: 650, fatX100: 490, carbsX100: 2260 });
  assert.deepEqual(result?.warnings, []);
  for (const other of [
    { ...paddle, width: 1200 },
    { ...paddle, tokens: paddle.tokens.filter(({ text }) => text !== "4,9г") },
    { ...paddle, tokens: paddle.tokens.map((token) => token.text === "4,9г" ? { ...token, text: "49г" } : token) },
    { ...paddle, tokens: paddle.tokens.map((token) => token.text === "4,9г" ? { ...token, x: 0.361 } : token) },
    { ...paddle, tokens: [...paddle.tokens, word("37", 0.31, 0.43)] },
  ]) assert.equal(parsePaddleConsensus(fast, other, horizontal), fast);
});

test("staggered stacks preserve printed values and require a corroborated reference amount", () => {
  const labels = [word("Белки", 0.10, 0.32, 0.10), word("Жиры", 0.27, 0.34, 0.10), word("Углеводы", 0.44, 0.35, 0.10)];
  const units = labels.map((label) => ({ ...label, y: label.y + 0.05, text: "(грамм)" }));
  const readings = [word("3,0", 0.125, 0.50), word("1,0", 0.295, 0.52), word("4,0", 0.465, 0.53),
    word("156", 0.657, 0.52), word("37", 0.81, 0.515)];
  const basis = word("Пищевая ценность на 100 г", 0.08, 0.19, 0.55);
  const panel = [...labels, ...units, ...readings, word("(калорийность)", 0.60, 0.35, 0.31), word("(кДж)", 0.64, 0.42, 0.08)];
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [basis, ...panel] };
  const fast: OcrDocument = { ...horizontal, tokens: [basis, readings[2]!, readings[3]!] };
  const initial = parseNutritionLabel(fast);
  const expected = { kcalX100: 3700, proteinX100: 300, fatX100: 100, carbsX100: 400 };
  assert.deepEqual(parsePaddleConsensus(initial, paddle, fast)?.nutrients, expected);
  assert.equal(parsePaddleConsensus(initial, { ...paddle, tokens: [...paddle.tokens, word("<", 0.28, 0.52, 0.013)] }, fast), initial);
  const wrongEnergy = { ...paddle, tokens: paddle.tokens.map((token) => token.text === "37" ? { ...token, text: "39" } : token) };
  assert.equal(parsePaddleConsensus(initial, wrongEnergy, fast), initial);
  const readableHeader = [word("Пищевая", 0.08, 0.19, 0.11), word("ценность", 0.20, 0.19, 0.13), word("на", 0.34, 0.19),
    word("100", 0.40, 0.19), word("г", 0.46, 0.19, 0.02)];
  const alternate = { ...fast, tokens: [...readableHeader, readings[2]!, readings[3]!] };
  const partial = { ...fast, tokens: [word("100", 0.40, 0.19), word("гп", 0.46, 0.19, 0.03), readings[2]!, readings[3]!] };
  const noBasis = parseNutritionLabel(partial);
  const noBasisPaddle = { ...paddle, tokens: panel };
  assert.equal(noBasis.basis, null);
  assert.deepEqual(parsePaddleConsensus(noBasis, noBasisPaddle, partial, alternate)?.nutrients, expected);
  const shifted = { ...partial, tokens: partial.tokens.map((token) => token.text === "100" ? { ...token, y: 0.08 } : token) };
  assert.equal(parsePaddleConsensus(noBasis, noBasisPaddle, shifted, alternate), noBasis);
});

test("a table using split OCR blocks can confirm all macros through the printed energy", () => {
  const heading = word("Typical nutrition information per 100 g", 0.05, 0.10, 0.80);
  const fast: OcrDocument = { ...horizontal, tokens: [heading] };
  const initial = parseNutritionLabel(fast);
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [heading,
    word("Energy", 0.08, 0.19), word("376 kcal", 0.78, 0.19, 0.15),
    word("Fat", 0.08, 0.28), word("0.3 g", 0.79, 0.28, 0.12),
    word("Carbohydrate", 0.08, 0.36, 0.26), word("90.5 g", 0.79, 0.36, 0.12),
    word("Protein", 0.08, 0.44), word("2.9 g", 0.79, 0.44, 0.12)] };
  assert.deepEqual(parsePaddleConsensus(initial, paddle, fast)?.nutrients, { kcalX100: 37600, proteinX100: 290, fatX100: 30, carbsX100: 9050 });
  const misread = { ...paddle, tokens: paddle.tokens.map((token) => token.text === "0.3 g" ? { ...token, text: "3 g" } : token) };
  assert.equal(parsePaddleConsensus(initial, misread, fast)?.nutrients.fatX100, null);
});

test("a single reference column can corroborate printed macros using fibre and both energy units", () => {
  const fast: OcrDocument = { ...horizontal, tokens: [] };
  const initial = parseNutritionLabel(fast);
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [
    word("Nährwerte pro 100 g", 0.08, 0.04, 0.35), word("Typical nutrition information per 100 g", 0.08, 0.11, 0.75),
    word("Energy", 0.08, 0.19), word("1546 kJ", 0.78, 0.19, 0.13), word("365 kcal", 0.78, 0.22, 0.13),
    word("Fett / fat", 0.08, 0.30), word("3,6 g", 0.78, 0.30, 0.12),
    word("Kohlenhydrate /", 0.08, 0.39, 0.20), word("73 g", 0.78, 0.39, 0.12),
    word("Ballaststoffe / fibre", 0.08, 0.49, 0.25), word("3,4 g", 0.78, 0.49, 0.12),
    word("Eiweiß / protein", 0.08, 0.58, 0.25), word("8,5 g", 0.78, 0.58, 0.12),
  ] };
  assert.deepEqual(parsePaddleConsensus(initial, paddle, fast)?.nutrients, {
    kcalX100: 36500, proteinX100: 850, fatX100: 360, carbsX100: 7300,
  });
  const replacements = [
    ["1546 kJ", "1576 kJ"], ["Ballaststoffe / fibre", "Salz / salt"], ["73 g", "78 g"], ["3,4 g", "<3,4 g"],
  ] as const;
  for (const [original, replacement] of replacements) {
    const tokens = paddle.tokens.map((token) => token.text === original ? { ...token, text: replacement } : token);
    assert.equal(parsePaddleConsensus(initial, { ...paddle, tokens }, fast)?.nutrients.proteinX100, null);
  }
  const twoAmounts = [...paddle.tokens, word("3,4 g", 0.55, 0.49, 0.12)];
  assert.equal(parsePaddleConsensus(initial, { ...paddle, tokens: twoAmounts }, fast)?.nutrients.proteinX100, null);
});

test("dry, prepared serving and prepared volume keep separate amounts and verify Cal against kJ", () => {
  const headers = [
    word("NUTRITION INFORMATION", 0.04, 0.03, 0.34), word("Servingsj ; per package: 4", 0.04, 0.09, 0.40),
    word("Serving size: 250mL as preparedt", 0.04, 0.15, 0.54), word("Avg qty", 0.32, 0.21, 0.11),
    word("Avg qty", 0.49, 0.21, 0.11), word("% DI* per", 0.64, 0.21, 0.11), word("Avg qty", 0.82, 0.21, 0.11),
    word("per 100g dry", 0.28, 0.27, 0.16), word("per servingt", 0.46, 0.27, 0.16),
    word("servingt", 0.65, 0.27, 0.09), word("per 100mLt", 0.78, 0.27, 0.18),
  ];
  const cells = [
    word("Energy", 0.04, 0.34, 0.14), word("1200 kJ", 0.32, 0.34, 0.10), word("120 kJ", 0.51, 0.34, 0.10), word("46 kJ", 0.84, 0.34, 0.09),
    word("(287Cal)", 0.32, 0.40, 0.10), word("(29Cal)", 0.51, 0.40, 0.10), word("(11Cal)", 0.84, 0.40, 0.09),
    word("Protein", 0.04, 0.47, 0.14), word("6.1g", 0.32, 0.47, 0.08), word("0.6g", 0.51, 0.47, 0.08),
    word("1%", 0.67, 0.47, 0.08), word("0.2g", 0.84, 0.47, 0.08),
    word("Fat, total", 0.04, 0.53, 0.18), word("0.7g", 0.32, 0.53, 0.08), word("<0.1g", 0.51, 0.53, 0.08),
    word("0.1%", 0.67, 0.53, 0.08), word("<0.1g", 0.84, 0.53, 0.08),
    word("Carbohydrate", 0.04, 0.59, 0.24), word("63.1g", 0.32, 0.59, 0.08), word("6.3g", 0.51, 0.59, 0.08), word("2.4g", 0.84, 0.59, 0.08),
  ];
  const coordinate: OcrDocument = { ...horizontal, tokens: [...headers, ...cells] };
  const paddle: OcrDocument = { ...coordinate, geometry: "LINE" };
  const dry = { kcalX100: 28700, proteinX100: 610, fatX100: 70, carbsX100: 6310 };
  const parsed = parseNutritionLabel(coordinate);
  const [, serving, prepared] = parsed.basisCandidates;
  assert.deepEqual(parsed.basis, { unit: "G", amountX10: 1000 });
  assert.deepEqual(parsed.nutrients, dry);
  assert.deepEqual(serving?.basis, { unit: "ML", amountX10: 2500 });
  assert.deepEqual(parseNutritionLabel(coordinate, serving?.id).nutrients, { kcalX100: 2900, proteinX100: 60, fatX100: null, carbsX100: 630 });
  assert.deepEqual(parseNutritionLabel(coordinate, prepared?.id).nutrients, { kcalX100: 1100, proteinX100: 20, fatX100: null, carbsX100: 240 });
  assert.equal(parseNutritionLabel(paddle).basis, null);
  const lostUnits = { "(287Cal)": "(287(al)", "6.1g": "6.1", "0.7g": "0.7", "63.1g": "63.1" } as const;
  const digits = cells.filter(({ text }) => Object.hasOwn(lostUnits, text)).map((token) => {
    const text = lostUnits[token.text as keyof typeof lostUnits];
    return { ...token, text, width: token.width * text.length / token.text.length };
  });
  const read = (headers: readonly OcrToken[], digits: readonly OcrToken[]) => {
    const fast = { ...horizontal, tokens: [...headers, ...digits] };
    return parsePaddleConsensus(parseNutritionLabel(fast), paddle, fast);
  };
  assert.deepEqual(read(headers, digits)?.nutrients, dry);
  assert.equal(read(headers, digits.map((token) => token.text === "6.1" ? { ...token, x: 0.51 } : token))?.nutrients.proteinX100, null);
  assert.equal(read(headers.filter(({ text }) => text !== "per 100mLt"), digits)?.nutrients.kcalX100, null);
});

test("a bare second OCR reading corroborates only the same printed number and location", () => {
  const heading = word("Typical nutrition information per 100 ml", 0.05, 0.10, 0.80);
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [heading,
    word("Protein", 0.08, 0.22), word("3,4 g", 0.78, 0.22, 0.12)] };
  const read = (text: string, x = 0.78, y = 0.22, header = heading) => {
    const fast = { ...horizontal, tokens: [header, word(text, x, y, 0.09)] };
    return parsePaddleConsensus(parseNutritionLabel(fast), paddle, fast)?.nutrients.proteinX100;
  };
  assert.equal(read("3.40"), 340);
  assert.equal(read("3.40", 0.78, 0.40), null);
  assert.equal(read("3.40", 0.53, 0.22), null);
  assert.equal(read("3.40 mg"), null);
  assert.equal(read("<3.40"), null);
  assert.equal(read("3.40", 0.78, 0.22, { ...heading, text: "Typical nutrition information per 100 g" }), null);
});

test("a damaged serving header needs all five printed ratios and independent readings in the same column", () => {
  const header = word("0/28g %R1*", 0.73, 0.11, 0.18);
  const document: OcrDocument = { ...horizontal, tokens: [
    word("Información nutricional", 0.04, 0.11, 0.35), word("100 g", 0.52, 0.11, 0.12), header,
    word("Energía", 0.04, 0.20, 0.14), word("1920 kJ", 0.52, 0.20, 0.12), word("538 kJ", 0.74, 0.20, 0.12),
    word("461 kcal", 0.52, 0.25, 0.12), word("129 kcal", 0.74, 0.25, 0.12),
    word("Grasas", 0.04, 0.32, 0.14), word("29,5 g", 0.52, 0.32, 0.12), word("8,3 g", 0.74, 0.32, 0.12),
    word("Hidratos de carbono", 0.04, 0.40, 0.28), word("44,1 g", 0.52, 0.40, 0.12), word("12,3 g", 0.74, 0.40, 0.12),
    word("Proteínas", 0.04, 0.48, 0.19), word("4,4 g", 0.52, 0.48, 0.12), word("1,2 g", 0.74, 0.48, 0.12),
  ] };
  const expected = { kcalX100: 46100, proteinX100: 440, fatX100: 2950, carbsX100: 4410 };
  const selected = parseNutritionLabel(document);
  assert.deepEqual(selected.nutrients, expected);
  const portion = selected.basisCandidates.find(({ basis }) => basis.amountX10 === 280);
  assert.ok(portion);
  assert.deepEqual(parseNutritionLabel(document, portion.id).nutrients, { kcalX100: 12900, proteinX100: 120, fatX100: 830, carbsX100: 1230 });
  for (const [original, changed] of [[header.text, "0/29g %R1*"], [header.text, "0/28g"], ["8,3 g", "8,8 g"], ["538 kJ", "580 kJ"]]) {
    const tokens = document.tokens.map((token) => token.text === original ? { ...token, text: changed! } : token);
    assert.equal(parseNutritionLabel({ ...document, tokens }).basisCandidates.length, 1);
  }
  const witnesses = document.tokens.filter((token) => ["461 kcal", "29,5 g", "44,1 g"].includes(token.text));
  const paddle = { ...document, geometry: "LINE" } as const;
  const fast = { ...document, tokens: witnesses };
  assert.deepEqual(parsePaddleConsensus(parseNutritionLabel(fast), paddle, fast)?.nutrients, expected);
  const displaced = { ...fast, tokens: witnesses.map((token) => token.text === "461 kcal" ? { ...token, x: 0.74 } : token) };
  assert.equal(parsePaddleConsensus(parseNutritionLabel(displaced), paddle, displaced)?.nutrients.kcalX100, null);
});

test("wrapped reference columns can use a separately confirmed heading and split kJ cells", () => {
  const header = word("100g", 0.78, 0.18, 0.075);
  const firstKj = word("2005", 0.78, 0.28, 0.074);
  const secondKj = word("802", 0.90, 0.28, 0.05);
  const kcal = word("483", 0.79, 0.35, 0.055);
  const headings = [word("Nutrition", 0.05, 0.06, 0.2), word("per", 0.78, 0.13, 0.072), word("per", 0.89, 0.13, 0.07),
    word("Typical values", 0.05, 0.18, 0.25), word("40g", 0.89, 0.18, 0.07)];
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [
    ...headings, { ...header, text: "1009", confidence: 0.52 },
    word("Energy kJ/Énergie", 0.05, 0.28, 0.40), word("2005802", 0.77, 0.28, 0.19),
    word("Energy kcal/Énergie", 0.05, 0.35, 0.40), word("483 193", 0.78, 0.35, 0.18),
    word("Fat", 0.05, 0.44, 0.12), word("29.9g 12.0g", 0.77, 0.44, 0.20),
    word("Carbohydrate", 0.05, 0.53, 0.24), word("27.9g 11.2g", 0.77, 0.53, 0.20),
    word("Protein", 0.05, 0.62, 0.16), word("14.7g 5.9g", 0.77, 0.62, 0.19),
  ] };
  const fast = { ...horizontal, tokens: [...headings, header, firstKj, secondKj, kcal, word("Energy kcal", 0.05, 0.35, 0.24)] };
  const expected = { kcalX100: 48300, proteinX100: 1470, fatX100: 2990, carbsX100: 2790 };
  const draft = parseNutritionLabel(fast);
  assert.deepEqual(parsePaddleConsensus(draft, paddle, fast)?.nutrients, expected);
  const cleanTable = { ...paddle, geometry: undefined, tokens: paddle.tokens.flatMap((token) =>
    token.text === "1009" ? [header] : token.text === "2005802" ? [firstKj, secondKj] : [token]) };
  const cleanDraft = parseNutritionLabel(cleanTable);
  assert.deepEqual(cleanDraft.nutrients, expected);
  const portion = cleanDraft.basisCandidates.find(({ basis }) => basis.amountX10 === 400);
  assert.ok(portion);
  assert.deepEqual(parseNutritionLabel(cleanTable, portion.id).nutrients, { kcalX100: 19300, proteinX100: 590, fatX100: 1200, carbsX100: 1120 });

  for (const [source, edit] of [[firstKj, { text: "2006" }], [secondKj, { y: 0.42 }], [header, { confidence: 0.75 }], [kcal, { x: 0.89 }]] as const) {
    const shifted = { ...fast, tokens: fast.tokens.map((token) => token === source ? { ...token, ...edit } : token) };
    assert.equal(parsePaddleConsensus(draft, paddle, shifted)?.nutrients.proteinX100, null);
  }
  const inconsistent = { ...paddle, tokens: paddle.tokens.map((token) => token.text === "14.7g 5.9g" ? { ...token, text: "14.7g 6.7g" } : token) };
  assert.equal(parsePaddleConsensus(draft, inconsistent, fast)?.nutrients.proteinX100, null);
});

test("line-mode calories are left unresolved when coordinates show a competing column", () => {
  const heading = word("Nutrition information per 100 g", 0.05, 0.10, 0.72);
  const fast: OcrDocument = { ...horizontal, tokens: [heading, word("85", 0.77, 0.22, 0.05)] };
  const initial = parseNutritionLabel(fast);
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [heading, word("Other print 475 kcal", 0.32, 0.22, 0.25),
    word("85 kcal", 0.77, 0.22, 0.12)] };
  assert.equal(parseNutritionLabel(paddle).nutrients.kcalX100, 8500);
  assert.equal(parsePaddleConsensus(initial, paddle, fast)?.nutrients.kcalX100, null);
  const onlyOne = { ...paddle, tokens: paddle.tokens.filter((token) => token.text !== "Other print 475 kcal") };
  assert.equal(parsePaddleConsensus(initial, onlyOne, fast)?.nutrients.kcalX100, 8500);
});

test("printed column scaling completes the selected amounts only when both energy units and all macro rows agree", () => {
  const header = [word("Typical values", 0.05, 0.05, 0.22), word("Per", 0.53, 0.05, 0.06), word("Per", 0.77, 0.05, 0.06),
    word("100g", 0.52, 0.12, 0.08), word("PACK", 0.76, 0.12, 0.10)];
  const fast: OcrDocument = { ...horizontal, tokens: [...header, word("176 kcal", 0.51, 0.30, 0.12)] };
  const paddle: OcrDocument = { ...horizontal, geometry: "LINE", tokens: [...header,
    word("Energy kj", 0.05, 0.22, 0.17), word("739", 0.53, 0.22, 0.07), word("1329", 0.77, 0.22, 0.08),
    word("Energy kcal", 0.05, 0.30, 0.20), word("176", 0.53, 0.30, 0.06), word("316", 0.77, 0.30, 0.08),
    word("Fat", 0.05, 0.38, 0.07), word("4.9g", 0.52, 0.38, 0.08), word("8.8g", 0.76, 0.38, 0.10),
    word("Carbohydrate", 0.05, 0.46, 0.22), word("18.5g", 0.52, 0.46, 0.08), word("33.3g", 0.76, 0.46, 0.10),
    word("Protein", 0.05, 0.54, 0.14), word("13.1g", 0.52, 0.54, 0.08), word("23.6g", 0.76, 0.54, 0.10)] };
  const first = parseNutritionLabel(fast);
  assert.deepEqual(parsePaddleConsensus(first, paddle, fast)?.nutrients, { kcalX100: 17600, proteinX100: 1310, fatX100: 490, carbsX100: 1850 });
  for (const [before, after] of [["1329", "1460"], ["8.8g", "8.8%"], ["8.8g", "6.8g"], ["Energy kj", "Energy"]]) {
    const inconsistent = { ...paddle, tokens: paddle.tokens.map((token) => token.text === before ? { ...token, text: after! } : token) };
    assert.deepEqual(parsePaddleConsensus(first, inconsistent, fast)?.nutrients, first.nutrients);
  }
  const measured = (weight: number) => ({ ...paddle, tokens: paddle.tokens.map((token) => token.text === "PACK"
    ? { ...token, width: 0.20, text: `Per serving ${weight}g` } : token) });
  assert.equal(parsePaddleConsensus(first, measured(180), fast)?.nutrients.proteinX100, 1310);
  assert.equal(parsePaddleConsensus(first, measured(170), fast)?.nutrients.proteinX100, null);
});
