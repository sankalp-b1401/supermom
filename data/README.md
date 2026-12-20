# Nutrition reference data

The raw datasets behind the `FoodItem` reference table (F4). Phase 2 has a one-off seed script that turns
them into about 500 common ingredients plus Indian staples, with Hindi and regional aliases.

## Datasets we use

| Dataset | File in `raw/` | Licence | Credit line for the README |
|---|---|---|---|
| **Indian Food Composition Tables (IFCT) 2017**, ICMR-NIN (528 Indian foods, plus 14 oils) | `ifct/compositions.csv` (1.2 MB) + `ifct/IFCT2017.pdf` (the book, 12 MB) | **Copyright NIN.** The book encourages use of the data with acknowledgement, but storing it electronically "for creating a product" needs NIN's written permission: get it before any real release | "Longvah T, Ananthan R, Bhaskarachary K, Venkaiah K. Indian Food Composition Tables 2017. National Institute of Nutrition (ICMR), Hyderabad." Digital copy: github.com/nodef/ifct2017 |
| USDA FoodData Central: **SR Legacy** (Apr 2018, final release, 7,793 foods) | `usda/FoodData_Central_sr_legacy_food_csv_2018-04.zip` (5.8 MB) | Public domain, published under **CC0 1.0** | "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, SR Legacy (2018). fdc.nal.usda.gov" |
| USDA FoodData Central: **Foundation Foods** (29 Oct 2026, 424 foods) | `usda/FoodData_Central_foundation_food_json_2026-10-29.zip` (0.7 MB) | Public domain, **CC0 1.0** | "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, Foundation Foods (Oct 2026). fdc.nal.usda.gov" |
| UK **McCance and Widdowson's Composition of Foods Integrated Dataset (CoFID) 2021** (2,887 foods) | `cofid/McCance_Widdowsons_CoFID_2021.xlsx` (4.4 MB) + `cofid/CoFID_2021_user_guide.pdf` | **Open Government Licence v3.0** (reuse allowed, attribution required) | "Contains public sector information licensed under the Open Government Licence v3.0. Public Health England, McCance and Widdowson's The Composition of Foods Integrated Dataset 2021." |
| **Indian Nutrient Databank (INDB)**, Anuvaad Solutions, release 2024.11 (1,014 Indian dishes, cooked as eaten) | `indb/Anuvaad_INDB_2024.11.xlsx` (1.0 MB) | **No licence stated** (see below). Anuvaad calls it "an open-access database"; site footer "© 2021 Anuvaad Solutions". | "Indian Nutrient Databank (INDB), Anuvaad Solutions, www.anuvaad.org.in. Vijayakumar A, Dubasi HB, Awasthi A, Jaacks LM. Development of an Indian Food Composition Database. Current Developments in Nutrition. 2024." |

USDA and CoFID allow us to copy the values into our own table, ship them in a public repo and use them in the app,
as long as the credits above appear in the README (a hackathon rule as well). INDB is in use by decision
(17 Dec 2026) even though its licence is unclear; see the next section.

### Which source a value comes from

1. **IFCT**, the first choice for raw Indian ingredients.
2. **USDA, then CoFID**, for foods IFCT lacks, and for nutrients it doesn't measure in a food it has (the `fallback`
   column of `ingredients.csv`): vitamin B12, vitamin D.
3. **INDB**, for cooked dishes only. Dishes whose numbers can't be right (the whole pan of frying oil counted) are blank;
   CoFID or USDA covers the common ones.
4. **Nothing.** A value no source has is null. The AI never supplies or estimates a nutrition value.

The digital copy of IFCT was checked against the printed book for the nutrients we use. Paneer was wrong and is corrected in
`services/nutrition/seed/sources.py`. Chicken stays on USDA: IFCT's skinless cuts are oddly fatty, and its chicken leg is
printed with twice the energy its protein and fat give. Carbohydrate includes fibre in every ingredient source.

### INDB: what it is for, and its licence caveat

**What it adds.** The others are mostly *ingredients*. INDB is 1,014 *dishes* as Indians cook them
(sarson ka saag, makki ki roti, gajar ka halwa, poha, besan chilla, rajma curry, 30 paneer dishes…), with
about 40 nutrients per 100 g plus a typical serving size (`servings_unit`, `unit_serving_*` columns), in one
sheet. Uses:
- **Quick-text meal logging (F6):** "1 plate rajma chawal" can match an INDB dish directly instead of being
  estimated by the LLM.
- **Cross-check for the recipe calculator (F4):** golden tests compare our ingredient-based estimate for a
  saved recipe with INDB's value for the same dish.
- **Agent answers:** nutrition-gap suggestions can name common dishes with real numbers.

Keep INDB rows in the FoodItem table with `source: "INDB"` so they can be removed in one step if needed.

**Licence caveat.** Checked 17 Dec 2026: the Anuvaad site, its INDB page and the workbook (one sheet, data
only) state no licence or terms of use. The GitHub copy has no licence file. The paper's page could not be
reached to check its licence. INDB's ingredient values come largely from ICMR-NIN's IFCT 2017, which is
copyrighted. "Open access" is not a licence, so redistribution in a public repo is not clearly allowed.
To reduce the risk:
- Credit it as above in the app README and the writeup.
- Commit only the derived seed rows we actually use, not the original workbook (`data/raw/` stays gitignored).
- Ask the authors for written permission (contact form on anuvaad.org.in). If they say no, drop the
  `source: "INDB"` rows.

### Why CoFID for Indian staples

USDA has no paneer, ghee (only "butter oil"), urad, toor or jaggery. CoFID covers a lot of South Asian food
because of the UK's South Asian communities: `Cheese, Paneer`, ghee dishes, chapati flour and chapatis,
black gram (urad) and mung dahl raw and boiled, soya, mustard leaves, `Saag, homemade`, `Methi aloo`,
`Curry, bhindi subji` and more. USDA SR Legacy fills some gaps under other names: besan = `Chickpea flour (besan)`,
toor dal = `Pigeon peas (red gram), mature seeds, raw`, makki atta = `Cornmeal, whole-grain, yellow`,
ghee ≈ `Butter oil, anhydrous`. These go in the alias table. **Missing as ingredients from all of them: jaggery and poha
(flattened rice)** (INDB has poha only as a cooked dish). IFCT has both.

## Datasets we checked and are **not** using

| Dataset | Why not |
|---|---|
| Open Food Facts (ODbL) | Packaged products only, not raw ingredients; ODbL share-alike would also apply to our derived table. |

## Not committed to git

`data/raw/` is about 13 MB of downloads. Add it to `.gitignore` and keep only the seed output
(`data/seed/food_items.json`) in the repo. To fetch the raw files again:

```bash
mkdir -p data/raw/usda data/raw/cofid
curl -L -o data/raw/usda/FoodData_Central_sr_legacy_food_csv_2018-04.zip https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip
curl -L -o data/raw/usda/FoodData_Central_foundation_food_json_2026-10-29.zip https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip
curl -L -o data/raw/cofid/McCance_Widdowsons_CoFID_2021.xlsx "https://assets.publishing.service.gov.uk/media/60538b91e90e07527df82ae4/McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx"
mkdir -p data/raw/indb
curl -L -o data/raw/indb/Anuvaad_INDB_2024.11.xlsx https://www.anuvaad.org.in/wp-content/uploads/2020/07/Anuvaad_INDB_2024.11.xlsx
```

The USDA server is slow (a 6 MB file took about 5 minutes on 17 Dec 2026).

SHA-256 of the files downloaded on 17 Dec 2026:

```
b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0  usda/FoodData_Central_sr_legacy_food_csv_2018-04.zip
dd414cc9f1a132626bad354ef6655972c78b44aff14f16114dc899708663c579  usda/FoodData_Central_foundation_food_json_2026-10-29.zip
436e9445ef2adb2a75f3d7edd51302de3adad25385f9795fc94ba58bd030e97d  cofid/McCance_Widdowsons_CoFID_2021.xlsx
cbac83af403531f1db260a15de058ceca1c1bae6707a8748ee3788fee7f945ec  cofid/CoFID_2021_user_guide.pdf
c39023890f45b86b7f68578a4f740c5772234402111054c28a7a867d8dda25d9  indb/Anuvaad_INDB_2024.11.xlsx
```

**Gotcha:** the Oct 2026 Foundation Foods **CSV** zip is incomplete: it has no `food.csv` or `food_nutrient.csv`.
Use the JSON release for Foundation Foods; the SR Legacy CSV is complete.
