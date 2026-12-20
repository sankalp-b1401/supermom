import { StyleSheet, View } from 'react-native';

import { Chip, Chips, Input, Stepper, Text } from '@/components/ui';
import type { Diet, Profile } from '@/lib/profile';

/** Editable copy of the optional profile answers, shared by onboarding and settings. */
export type ProfileDraft = {
  diet: Diet | null;
  allergies: string[];
  /** Typed into "Other allergies" and not added yet. Saving adds it, so an allergy is never lost. */
  otherAllergy: string;
  dislikes: string;
  homeCuisines: string[];
  favouriteCuisines: string[];
  cooktop: string | null;
  burners: number;
  pressureCooker: boolean;
  oven: boolean;
  microwave: boolean;
  airFryer: boolean;
  mixer: boolean;
  householdSize: number;
  age: string;
  sex: 'female' | 'male' | 'other' | null;
  heightCm: string;
  weightKg: string;
  activityLevel: 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active' | null;
};

export const DIETS: { value: Diet; label: string }[] = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'non_vegetarian', label: 'Non-veg' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'jain', label: 'Jain' },
];
const ALLERGIES = ['Peanuts', 'Tree nuts', 'Dairy', 'Gluten', 'Eggs', 'Soy', 'Shellfish', 'Sesame'];
const HOME_CUISINES = [
  'Punjabi',
  'Gujarati',
  'Bengali',
  'South Indian',
  'Maharashtrian',
  'Rajasthani',
  'Kashmiri',
  'Goan',
  'Hyderabadi',
  'North-Eastern',
  'Bihari',
  'Other',
];
const FAV_CUISINES = ['Indian', 'Chinese', 'Italian', 'Mexican', 'Thai', 'Continental', 'Japanese', 'Middle Eastern'];
const COOKTOPS = [
  { value: 'gas', label: 'Gas' },
  { value: 'induction', label: 'Induction' },
  { value: 'electric', label: 'Electric' },
  { value: 'none', label: 'No cooktop' },
];
const SEXES = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
] as const;
const ACTIVITY = [
  { value: 'sedentary', label: 'Mostly sitting' },
  { value: 'light', label: 'Light' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'active', label: 'Active' },
  { value: 'very_active', label: 'Very active' },
] as const;

export function draftFromProfile(p: Profile | null): ProfileDraft {
  const k = p?.kitchen ?? {};
  const b = p?.bodyStats ?? {};
  return {
    diet: p?.diet ?? null,
    allergies: (p?.allergies ?? []).filter((x): x is string => !!x),
    otherAllergy: '',
    dislikes: (p?.dislikes ?? []).filter(Boolean).join(', '),
    homeCuisines: (p?.homeCuisine ?? '').split(', ').filter(Boolean),
    favouriteCuisines: (p?.favouriteCuisines ?? []).filter((x): x is string => !!x),
    cooktop: k.cooktop ?? null,
    burners: k.burners ?? 2,
    pressureCooker: k.pressureCooker ?? false,
    oven: k.oven ?? false,
    microwave: k.microwave ?? false,
    airFryer: k.airFryer ?? false,
    mixer: k.mixer ?? false,
    householdSize: p?.householdSize ?? 1,
    age: b.age ? String(b.age) : '',
    sex: b.sex ?? null,
    heightCm: b.heightCm ? String(b.heightCm) : '',
    weightKg: b.weightKg ? String(b.weightKg) : '',
    activityLevel: b.activityLevel ?? null,
  };
}

const num = (s: string) => {
  const n = Number(s.replace(',', '.'));
  return s.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

/** The allergies with whatever is still in the "Other allergies" field. */
const allAllergies = (d: ProfileDraft) => {
  const more = d.otherAllergy
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !d.allergies.some((a) => a.toLowerCase() === s.toLowerCase()))
    // "peanuts" is the Peanuts chip.
    .map((s) => ALLERGIES.find((a) => a.toLowerCase() === s.toLowerCase()) ?? s);
  return [...d.allergies, ...new Set(more)];
};

export function dietChanges(d: ProfileDraft) {
  return {
    diet: d.diet,
    allergies: allAllergies(d),
    dislikes: d.dislikes
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}
export function cuisineChanges(d: ProfileDraft) {
  return { homeCuisine: d.homeCuisines.join(', ') || null, favouriteCuisines: d.favouriteCuisines };
}
export function kitchenChanges(d: ProfileDraft) {
  return {
    kitchen: {
      cooktop: d.cooktop,
      burners: d.cooktop === 'none' ? 0 : d.burners,
      pressureCooker: d.pressureCooker,
      oven: d.oven,
      microwave: d.microwave,
      airFryer: d.airFryer,
      mixer: d.mixer,
    },
    householdSize: d.householdSize,
  };
}
export function bodyChanges(d: ProfileDraft) {
  const age = num(d.age);
  return {
    bodyStats: {
      age: age ? Math.round(age) : null,
      sex: d.sex,
      heightCm: num(d.heightCm),
      weightKg: num(d.weightKg),
      activityLevel: d.activityLevel,
    },
  };
}

type FieldProps = { draft: ProfileDraft; set: (patch: Partial<ProfileDraft>) => void };

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label" accessibilityRole="header">
        {label}
      </Text>
      <Chips>{children}</Chips>
    </View>
  );
}

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function DietFields({ draft, set }: FieldProps) {
  const custom = draft.allergies.filter((a) => !ALLERGIES.includes(a));
  return (
    <>
      <Choice label="Diet">
        {DIETS.map((d) => (
          <Chip
            key={d.value}
            label={d.label}
            selected={draft.diet === d.value}
            onPress={() => set({ diet: draft.diet === d.value ? null : d.value })}
          />
        ))}
      </Choice>
      <Choice label="Allergies">
        {[...ALLERGIES, ...custom].map((a) => (
          <Chip key={a} multi label={a} selected={draft.allergies.includes(a)} onPress={() => set({ allergies: toggle(draft.allergies, a) })} />
        ))}
      </Choice>
      <Input
        label="Other allergies"
        placeholder="Add another allergy"
        value={draft.otherAllergy}
        onChangeText={(t) => set({ otherAllergy: t })}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={() => set({ allergies: allAllergies(draft), otherAllergy: '' })}
      />
      <Input
        label="Foods you dislike"
        hint="Separate with commas."
        placeholder="Karela, mushrooms"
        value={draft.dislikes}
        onChangeText={(t) => set({ dislikes: t })}
      />
    </>
  );
}

export function CuisineFields({ draft, set }: FieldProps) {
  return (
    <>
      <Choice label="Home cuisines">
        {HOME_CUISINES.map((c) => (
          <Chip
            key={c}
            multi
            label={c}
            selected={draft.homeCuisines.includes(c)}
            onPress={() => set({ homeCuisines: toggle(draft.homeCuisines, c) })}
          />
        ))}
      </Choice>
      <Choice label="Cuisines you love">
        {FAV_CUISINES.map((c) => (
          <Chip
            key={c}
            multi
            label={c}
            selected={draft.favouriteCuisines.includes(c)}
            onPress={() => set({ favouriteCuisines: toggle(draft.favouriteCuisines, c) })}
          />
        ))}
      </Choice>
    </>
  );
}

function Count({ title, note, label, value, min, max, onChange }: { title: string; note?: string; label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        {note && (
          <Text variant="small" color="muted">
            {note}
          </Text>
        )}
      </View>
      <Stepper
        label={label}
        value={String(value)}
        minusDisabled={value <= min}
        plusDisabled={value >= max}
        onMinus={() => onChange(value - 1)}
        onPlus={() => onChange(value + 1)}
      />
    </View>
  );
}

const APPLIANCES = [
  { key: 'pressureCooker', label: 'Pressure cooker' },
  { key: 'microwave', label: 'Microwave' },
  { key: 'oven', label: 'Oven / OTG' },
  { key: 'airFryer', label: 'Air fryer' },
  { key: 'mixer', label: 'Mixer grinder' },
] as const;

type KitchenKey = 'cooktop' | 'burners' | (typeof APPLIANCES)[number]['key'];

/** `only`: just these answers, for the kitchen card in the chat. */
export function KitchenFields({ draft, set, only }: FieldProps & { only?: KitchenKey[] }) {
  const has = (k: KitchenKey) => !only || only.includes(k);
  const appliances = APPLIANCES.filter((a) => has(a.key));
  return (
    <>
      {has('cooktop') && <Choice label="Cooktop">
        {COOKTOPS.map((c) => (
          <Chip
            key={c.value}
            small={!!only}
            label={c.label}
            selected={draft.cooktop === c.value}
            onPress={() => set({ cooktop: draft.cooktop === c.value ? null : c.value })}
          />
        ))}
      </Choice>}
      {has('burners') && draft.cooktop !== 'none' && (
        <Count title="Burners" label="burners" value={draft.burners} min={1} max={6} onChange={(n) => set({ burners: n })} />
      )}
      {appliances.length > 0 && <Choice label="Appliances">
        {appliances.map((a) => (
          <Chip key={a.key} multi small={!!only} label={a.label} selected={draft[a.key]} onPress={() => set({ [a.key]: !draft[a.key] })} />
        ))}
      </Choice>}
      {!only && <Count
        title="People you cook for"
        note="Including you"
        label="people"
        value={draft.householdSize}
        min={1}
        max={12}
        onChange={(n) => set({ householdSize: n })}
      />}
    </>
  );
}

export function BodyStatsFields({ draft, set }: FieldProps) {
  return (
    <>
      <View style={[styles.row, { alignItems: 'flex-end' }]}>
        <View style={{ flex: 1 }}>
          <Input label="Age" placeholder="21" keyboardType="number-pad" value={draft.age} onChangeText={(t) => set({ age: t.replace(/\D/g, '').slice(0, 3) })} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Height (cm)" placeholder="170" keyboardType="decimal-pad" value={draft.heightCm} onChangeText={(t) => set({ heightCm: t })} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Weight (kg)" placeholder="65" keyboardType="decimal-pad" value={draft.weightKg} onChangeText={(t) => set({ weightKg: t })} />
        </View>
      </View>
      <Choice label="Sex">
        {SEXES.map((s) => (
          <Chip key={s.value} label={s.label} selected={draft.sex === s.value} onPress={() => set({ sex: draft.sex === s.value ? null : s.value })} />
        ))}
      </Choice>
      <Choice label="Activity level">
        {ACTIVITY.map((a) => (
          <Chip
            key={a.value}
            label={a.label}
            selected={draft.activityLevel === a.value}
            onPress={() => set({ activityLevel: draft.activityLevel === a.value ? null : a.value })}
          />
        ))}
      </Choice>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
