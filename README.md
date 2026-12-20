<p align="center"><img src="assets/images/mascot.png" alt="Supermom, the mascot" width="180"></p>

# Supermom

**Home food, wherever you are this winter.** Supermom is an Android app that keeps your family's recipes, helps you cook them
in the kitchen you actually have, and tells you what your meals are doing for you. Built for Winter Hacks 2026.

<p align="center"><img src=".github/images/home.png" alt="The Supermom home screen: today's pick, four ways to save a recipe, meals so far today and the winter kitchen card" width="300"></p>

## Who it's for

- **Students away from home**, who miss their mother's cooking and have one induction cooktop.
- **Anyone with guests on the way**, who has seven people coming, two burners, and no plan.
- **People looking after themselves in winter**, when there is less sun, less water and more frying.

## What it does

| | |
|---|---|
| **Recipe book** | Add a recipe from a YouTube link, an article, photos of a handwritten page, a voice note or plain text. An agent reads it and asks only about what's missing. |
| **Ask Supermom** | A kitchen agent that knows your recipes, diet, allergies, goals, equipment and what's in season. It plans menus, checks what you have, and draws a minute-by-minute cooking timeline for your burners. |
| **Nutrition** | Calories, protein, fibre and vitamins for every recipe, calculated from published food tables. The AI matches ingredients to the tables; it never makes up the numbers. |
| **Meal log** | Type or say "2 rotis and dal", or pick a recipe. Nothing is logged until you confirm it. |
| **Goals and reminders** | Daily targets and habits, with push reminders that stop once the goal is met. |
| **English, हिन्दी, Hinglish** | Read and cook any saved recipe in all three. |
| **Sharing** | Send a recipe by link or code. Whoever made it first stays credited, however often it's passed on. |
| **Pictures** | Skip the photo, and the recipe gets one made by AI. |

## How it's built

```mermaid
flowchart LR
  App["<b>Android app</b><br/>Expo + React Native"]

  subgraph AWS["AWS (Amplify Gen 2)"]
    Cognito["Cognito<br/>email + Google sign-in"]
    AppSync["AppSync<br/>GraphQL + live updates"]
    DB[("DynamoDB")]
    S3[("S3<br/>photos, voice notes")]
    Agent["Lambda: kitchen agent<br/>Strands Agents, streaming"]
    Guard["Bedrock Guardrails"]
    SFN["Step Functions: import<br/>fetch → extract → save"]
    Import["Lambda: add-recipe agent<br/>Strands Agents"]
    Fns["Lambda: nutrition, meal log,<br/>translation, sharing, pictures"]
    Sched["EventBridge Scheduler"]
    Remind["Lambda: reminders"]
  end

  AI["Gemini<br/>(or Claude on Bedrock)"]
  Flux["Cloudflare Workers AI<br/>recipe pictures"]
  Push["Expo push service"]

  App --> Cognito
  App <--> AppSync
  App --> S3
  App <-->|"chat stream"| Agent
  AppSync <--> DB
  AppSync --> Fns
  AppSync -->|"new import"| SFN --> Import
  Import --> AppSync
  Agent --> AppSync
  Agent --> Guard
  DB -->|"streams"| Fns
  AppSync -->|"save reminder"| Sched --> Remind --> Push --> App
  Agent --> AI
  Import --> AI
  Fns --> AI
  Fns --> Flux
```

### Where AWS fits

| Service | Its job here |
|---|---|
| **Amplify Gen 2** | The whole backend as TypeScript, in [`amplify/`](amplify) |
| **Cognito** | Sign-in by email or Google. The agent checks the token on every request |
| **AppSync** | The app's API. Live subscriptions show import progress and new totals |
| **DynamoDB** | Recipes, meals, goals and chats. Its streams start the daily totals, translations and pictures after a save |
| **Lambda** | Python for the agents and the nutrition engine, with replies streamed through a Function URL |
| **Step Functions** | The recipe import: each step has its own retries and time limit |
| **EventBridge Scheduler** | One schedule per reminder time, in the cook's own time zone |
| **S3** | Private storage for photos and voice notes |
| **Bedrock Guardrails** | Screens what goes into and comes out of the kitchen agent |
| **Strands Agents** | AWS's open-source agent framework, running both agents |

**About the model.** Both agents run on Google Gemini today. The code also supports Claude and Titan embeddings on Amazon
Bedrock, switched with `AI_PROVIDER` in [`amplify/backend.ts`](amplify/backend.ts); see
[`services/shared/llm.py`](services/shared/llm.py) and [`services/agent/model.py`](services/agent/model.py).

### Decisions worth a look

- **The model suggests and code does the sums.** The cooking timeline ([`schedule.py`](services/agent/schedule.py)) and the
  nutrition engine ([`services/nutrition`](services/nutrition)) are ordinary, tested Python.
- **The agent can't change your data on its own.** Logging a meal or editing your kitchen is a card you confirm.
- **Missing means missing.** When no food table has a value, the app says so and doesn't show a zero.

## Project layout

```
src/app/            screens (Expo Router)
src/components/     interface components
src/lib/            data access, sharing, notifications
src/theme/          colours, spacing and type
amplify/            the AWS backend: auth, data, storage, functions
services/           the Python behind the Lambda functions, with tests
  agent/            the kitchen agent
  recipe_agent/     the add-recipe agent, and importer/ the pipeline around it
  nutrition/        the nutrition engine
data/               food tables and the seasonal calendar
```

## Run it yourself

You need Node 24, Python 3.12, JDK 17, the Android SDK, an Android phone with USB debugging, an AWS account with a CLI
profile that can deploy Amplify, and a [Gemini API key](https://aistudio.google.com/apikey).

**1. Install**

```bash
git clone https://github.com/sankalp-b1401/supermom.git
cd supermom
npm install
```

**2. Add the backend's secrets.** Each command asks for the value, which is stored in your AWS account.

```bash
npx ampx sandbox secret set GEMINI_API_KEY
npx ampx sandbox secret set GOOGLE_CLIENT_ID        # Google sign-in: an OAuth client of type "Web application"
npx ampx sandbox secret set GOOGLE_CLIENT_SECRET
npx ampx sandbox secret set CLOUDFLARE_ACCOUNT_ID   # recipe pictures
npx ampx sandbox secret set CLOUDFLARE_API_TOKEN
```

To leave recipe pictures out, set `RECIPE_IMAGES` to `'off'` in `amplify/backend.ts` and skip the last two.

**3. Deploy the backend.** This also fills the food table and writes `amplify_outputs.json`, which the app needs.

```bash
npx ampx sandbox --once
```

**4. Add `google-services.json`** from your own Firebase project (Android package `com.bearlabs.supermom`) to the project
folder. Push reminders use it, and the Android build expects it.

**5. Run the app** on the connected phone.

```bash
npx expo run:android
```

After that, `npx expo start --dev-client` is enough unless you add a native package or change `app.json`.

### Tests

```bash
pip install pytest boto3 -r services/agent/requirements.txt -r services/recipe_images/requirements.txt
python -m pytest services
npx tsc --noEmit
npx expo lint
```

The tests run offline: they don't call an AI model or AWS.

### Recipe pictures

A recipe first saved with **Skip photo** gets a picture made in the background ([`services/recipe_images`](services/recipe_images))
on the free daily allowance of Cloudflare Workers AI. Keep that account on the Workers Free plan: past the allowance it refuses
requests instead of charging. Daily limits are at the top of `handler.py`. Setting `RECIPE_IMAGES` to `'off'` stops new ones.

## AI tools used

- **Building it:** Claude Code (Anthropic) as the AI coding assistant.
- **Artwork:** the mascot, illustrations and built-in dish pictures were made with AI.
- **In the app:** Google Gemini for the agents, recipe reading, voice notes, translation and ingredient matching;
  FLUX.2 [klein] on Cloudflare Workers AI for recipe pictures; Amazon Bedrock Guardrails for safety.

## Credits

**Nutrition data**

- Longvah T, Ananthan R, Bhaskarachary K, Venkaiah K. *Indian Food Composition Tables 2017.* National Institute of Nutrition
  (ICMR), Hyderabad. © NIN. Digital copy: [nodef/ifct2017](https://github.com/nodef/ifct2017).
- U.S. Department of Agriculture, Agricultural Research Service. [FoodData Central](https://fdc.nal.usda.gov), SR Legacy (2018)
  and Foundation Foods (2026). Public domain, CC0 1.0.
- Contains public sector information licensed under the
  [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Public Health
  England, *McCance and Widdowson's The Composition of Foods Integrated Dataset 2021*.
- *Indian Nutrient Databank (INDB)*, [Anuvaad Solutions](https://www.anuvaad.org.in). Vijayakumar A, Dubasi HB, Awasthi A,
  Jaacks LM. Development of an Indian Food Composition Database. *Current Developments in Nutrition*, 2024.

The Indian tables (IFCT and INDB) are used here for a non-commercial student project; a commercial release would need their
owners' permission. [`data/README.md`](data/README.md) says which source each value comes from.

**Fonts** Baloo 2, DM Sans and Fraunces, under the SIL Open Font License 1.1 (licences in [`assets/fonts`](assets/fonts)).
**Icons** [Lucide](https://lucide.dev), ISC. **Sample photos** Wikimedia Commons, credited one by one in
[`CREDITS.md`](assets/images/samples/CREDITS.md).

**Main libraries** [Expo](https://expo.dev), [React Native](https://reactnative.dev) and Reanimated (MIT);
[AWS Amplify](https://docs.amplify.aws) and [Strands Agents](https://strandsagents.com) (Apache 2.0); FastAPI and Pillow.

Nutrition figures are estimates to cook by, not medical advice.
