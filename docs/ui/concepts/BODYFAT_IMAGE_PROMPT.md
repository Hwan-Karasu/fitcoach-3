# Промт для рисунков «Процент жира по рисунку»

Статус: рабочий материал концепта (2026-11-09), `PROPOSED`. Нужен для UI-OWN-072… (лист «Процент жира», «Расчёт на главной»).

## Правила
- Генерировать **только по этому текстовому описанию**. Не загружать как образец скриншоты или картинки других приложений и не писать названия приложений в запросе.
- Результат — на обычном листе из 3×3 плиток без подписей и цифр: подписи и диапазоны в приложении выводим мы сами.
- Рисунки — оценка телосложения, а не измерение. Диапазоны ориентировочные, построены по общеупотребимым категориям (например, ACE) и **требуют подтверждения источником до реализации**.
- Запись о происхождении (ниже) заполняется сразу после генерации и хранится рядом с рисунками.

## Мужской набор: основной запрос
```
Create a single image: a 3x3 grid of nine equal rounded-square tiles on a plain dark navy
background with a thin gap between tiles. Each tile shows the same adult male torso, front
view, cropped at the collarbones (no head) and at the upper thighs, arms relaxed and hanging
slightly away from the body, wearing plain black fitted briefs. Grayscale semi-realistic
digital illustration, soft studio lighting from the top, smooth shading, anatomically
plausible, light grey tile background. Identical camera angle, framing, pose, skin tone and
lighting in all nine tiles; only the body fat changes, from very lean in the top-left tile
to obese in the bottom-right tile, in nine clear, evenly spaced steps (left to right, top
to bottom):
1) 6-9% body fat: very lean, clear six-pack, visible obliques, defined chest and shoulders
2) 10-13%: lean athletic, defined abs, defined chest
3) 14-17%: fit, abs softly visible, smooth chest
4) 18-21%: healthy average, abs not visible, flat soft stomach
5) 22-25%: soft midsection, slight belly, rounder waist
6) 26-29%: rounded belly, small love handles, softer chest
7) 30-34%: pronounced belly, wide waist, soft chest
8) 35-39%: large belly overhanging the waistband, visible skin folds
9) 40%+: very large belly, wide waist and hips, soft chest and arms
No text, no numbers, no labels, no logos, no watermark.
```
Подписи под плитками в приложении: 6–9, 10–13, 14–17, 18–21, 22–25, 26–29, 30–34, 35–39, 40+ (без пропусков).

## Женский набор: основной запрос
```
Create a single image: a 3x3 grid of nine equal rounded-square tiles on a plain dark navy
background with a thin gap between tiles. Each tile shows the same adult female torso, front
view, cropped at the collarbones (no head) and at the upper thighs, arms relaxed and hanging
slightly away from the body, wearing a plain black sports top and plain black fitted briefs.
Neutral, non-sexualized, clinical anatomical illustration style. Grayscale semi-realistic
digital illustration, soft studio lighting from the top, smooth shading, anatomically
plausible, light grey tile background. Identical camera angle, framing, pose, skin tone and
lighting in all nine tiles; only the body fat changes, from very lean in the top-left tile
to obese in the bottom-right tile, in nine clear, evenly spaced steps (left to right, top
to bottom):
1) 14-17% body fat: very lean, defined abs, clear waist, toned shoulders
2) 18-21%: lean athletic, faint abs, defined waist
3) 22-25%: fit, smooth stomach, defined waist, soft hips
4) 26-29%: healthy average, soft stomach, rounded hips
5) 30-33%: soft stomach, fuller waist and hips
6) 34-37%: rounded belly, wider waist, fuller hips and arms
7) 38-41%: pronounced belly, wide waist and hips
8) 42-46%: large belly, visible folds, wide hips
9) 47%+: very large belly, wide waist and hips, fuller arms
No text, no numbers, no labels, no logos, no watermark.
```
Подписи под плитками в приложении: 14–17, 18–21, 22–25, 26–29, 30–33, 34–37, 38–41, 42–46, 47+.

## Если какая-то плитка получилась неудачной
Попросить поправить только её, не меняя остальные:
```
Regenerate only tile 5 (row 2, left). Keep the same character, pose, framing, lighting and
style as the other tiles. Make it clearly between tile 4 and tile 6 in body fat: [описание
из списка]. No text.
```
Просматривать ряд глазами: прогрессия должна идти ровно, без скачков и обратных шагов.

## Запись о происхождении (заполнить)
- Дата генерации: 2026-11-09 (время не записано).
- Сервис и тариф: ChatGPT, тариф Plus (со слов владельца). Модель не записана. Допускает ли тариф коммерческое использование результата, нужно проверить по текущим условиям OpenAI.
- Загружались ли образцы (должно быть «нет»): **нет**, подтверждено владельцем 2026-11-09. Какой именно запрос использовался для `male_grid_3x3.png` и `female_grid_3x3.png` (корень рабочей папки), владелец не уточнил; текст запроса нужно сохранить. Более ранние листы с подписями (в том числе мужские диапазоны 1–4 … 35–40, совпадающие с чужим приложением) в макете больше не используются.
- Сохранённый текст запроса: приложен к файлам рисунков.
- Кто выбирал и правил плитки:
- Условия сервиса проверены (дата, кто):

## Нарезка и использование
Требования к ресурсам (решение владельца 2026-11-09): 18 рисунков **одного размера**, на **одном общем фоне**, без рамок и подписей. Тогда приложению достаточно скруглить плитку, размер под обрезку не подбирается. Исходники (корень рабочей папки, 2026-11-09): женский `female_grid_3x3_unframed.png` 1200×2227 (фигуры около 380 px в ширину) и мужской `Анатомическая шкала телосложения.png` 923×1704 (около 295 px; прежние мужские листы владелец удалил, в новом руки не обрезаны). Нарезка: 18 ячеек одного соотношения сторон 440:657 на общем фоне #0E1118, каждая фигура вырезана строго в своих границах (чужие руки в ячейку не попадают); ячейки женского набора 440×657 px, мужского 316×472 px; в макете плитки приведены к 300×448. Мужской набор ниже по разрешению: для плотных экранов лучше перегенерировать его в том же размере, что женский, чтобы версии 2× и 3× были одного качества.

Лист режется на 18 плиток автоматически (как в макете), плитки сжимаются до нужных размеров для плотных экранов и подключаются как ресурсы приложения. Пометка «оценка» остаётся в интерфейсе; пометка источника в данных замеров — отдельное решение.
