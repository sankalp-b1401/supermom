import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Chip, Icon, Input, Text } from '@/components/ui';
import type { Diet, Profile } from '@/lib/profile';
import { colors, radii, spacing } from '@/theme/tokens';

/** Editable copy of the optional profile answers, shared by onboarding and settings. */
export type ProfileDraft = {
  diet: Diet | null;
  allergies: string[];
  dislikes: string;
  homeCuisine: string | null;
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
    dislikes: (p?.dislikes ?? []).filter(Boolean).join(', '),
    homeCuisine: p?.homeCuisine ?? null,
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

export function dietChanges(d: ProfileDraft) {
  return {
    diet: d.diet,
    allergies: d.allergies,
    dislikes: d.dislikes
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}
export function cuisineChanges(d: ProfileDraft) {
  return { homeCuisine: d.homeCuisine, favouriteCuisines: d.favouriteCuisines };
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

function Label({ children, hint }: { children: string; hint?: string }) {
  return (
    <View style={{ gap: 2, marginTop: spacing.sm }}>
      <Text variant="bodyStrong">{children}</Text>
      {hint && (
        <Text variant="small" color="muted">
          {hint}
        </Text>
      )}
    </View>
  );
}

function Wrap({ children }: { children: React.ReactNode }) {
  return <View style={styles.wrap}>{children}</View>;
}

function toggle(list: string[], v: string) {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function DietFields({ draft, set }: FieldProps) {
  const [other, setOther] = useState('');
  const custom = draft.allergies.filter((a) => !ALLERGIES.includes(a));
  return (
    <>
      <Label>Diet</Label>
      <Wrap>
        {DIETS.map((d) => (
          <Chip
            key={d.value}
            label={d.label}
            selected={draft.diet === d.value}
            onPress={() => set({ diet: draft.diet === d.value ? null : d.value })}
          />
        ))}
      </Wrap>
      <Label hint="Supermom will never suggest these.">Allergies</Label>
      <Wrap>
        {[...ALLERGIES, ...custom].map((a) => (
          <Chip
            key={a}
            label={a}
            icon={draft.allergies.includes(a) ? 'check' : undefined}
            selected={draft.allergies.includes(a)}
            onPress={() => set({ allergies: toggle(draft.allergies, a) })}
          />
        ))}
      </Wrap>
      <Input
        placeholder="Something else? Type it and press enter"
        value={other}
        onChangeText={setOther}
        returnKeyType="done"
        onSubmitEditing={() => {
          const v = other.trim();
          if (v && !draft.allergies.includes(v)) set({ allergies: [...draft.allergies, v] });
          setOther('');
        }}
      />
      <Label hint="Separate with commas.">Foods you dislike</Label>
      <Input placeholder="Karela, mushrooms" value={draft.dislikes} onChangeText={(t) => set({ dislikes: t })} />
    </>
  );
}

export function CuisineFields({ draft, set }: FieldProps) {
  return (
    <>
      <Label hint="The food that tastes like home.">Home cuisine</Label>
      <Wrap>
        {HOME_CUISINES.map((c) => (
          <Chip
            key={c}
            label={c}
            selected={draft.homeCuisine === c}
            onPress={() => set({ homeCuisine: draft.homeCuisine === c ? null : c })}
          />
        ))}
      </Wrap>
      <Label hint="Pick any.">Cuisines you love</Label>
      <Wrap>
        {FAV_CUISINES.map((c) => (
          <Chip
            key={c}
            label={c}
            icon={draft.favouriteCuisines.includes(c) ? 'check' : undefined}
            selected={draft.favouriteCuisines.includes(c)}
            onPress={() => set({ favouriteCuisines: toggle(draft.favouriteCuisines, c) })}
          />
        ))}
      </Wrap>
    </>
  );
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <View style={styles.stepper} accessibilityLabel={`${label}: ${value}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Fewer ${label}`}
        disabled={value <= min}
        onPress={() => onChange(Math.max(min, value - 1))}
        style={[styles.stepBtn, value <= min && { opacity: 0.4 }]}>
        <Icon name="remove" size={20} color="maroon" />
      </Pressable>
      <Text variant="heading" style={{ minWidth: 28, textAlign: 'center' }}>
        {value}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More ${label}`}
        disabled={value >= max}
        onPress={() => onChange(Math.min(max, value + 1))}
        style={[styles.stepBtn, value >= max && { opacity: 0.4 }]}>
        <Icon name="add" size={20} color="maroon" />
      </Pressable>
    </View>
  );
}

export function KitchenFields({ draft, set }: FieldProps) {
  const appliances: { key: keyof ProfileDraft; label: string }[] = [
    { key: 'pressureCooker', label: 'Pressure cooker' },
    { key: 'microwave', label: 'Microwave' },
    { key: 'oven', label: 'Oven / OTG' },
    { key: 'airFryer', label: 'Air fryer' },
    { key: 'mixer', label: 'Mixer grinder' },
  ];
  return (
    <>
      <Label>Cooktop</Label>
      <Wrap>
        {COOKTOPS.map((c) => (
          <Chip
            key={c.value}
            label={c.label}
            selected={draft.cooktop === c.value}
            onPress={() => set({ cooktop: draft.cooktop === c.value ? null : c.value })}
          />
        ))}
      </Wrap>
      {draft.cooktop !== 'none' && (
        <View style={styles.row}>
          <Text style={{ flex: 1 }}>Burners</Text>
          <Stepper label="burners" value={draft.burners} min={1} max={6} onChange={(n) => set({ burners: n })} />
        </View>
      )}
      <Label>Appliances</Label>
      <Wrap>
        {appliances.map((a) => (
          <Chip
            key={a.key}
            label={a.label}
            icon={draft[a.key] ? 'check' : undefined}
            selected={!!draft[a.key]}
            onPress={() => set({ [a.key]: !draft[a.key] } as Partial<ProfileDraft>)}
          />
        ))}
      </Wrap>
      <View style={[styles.row, { marginTop: spacing.sm }]}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">People you cook for</Text>
          <Text variant="small" color="muted">
            Including you
          </Text>
        </View>
        <Stepper
          label="people"
          value={draft.householdSize}
          min={1}
          max={12}
          onChange={(n) => set({ householdSize: n })}
        />
      </View>
    </>
  );
}

export function BodyStatsFields({ draft, set }: FieldProps) {
  return (
    <>
      <Text variant="small" color="muted">
        Optional. Used only to suggest goals later. Not medical advice.
      </Text>
      <View style={styles.row}>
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
      <Label>Sex</Label>
      <Wrap>
        {SEXES.map((s) => (
          <Chip key={s.value} label={s.label} selected={draft.sex === s.value} onPress={() => set({ sex: draft.sex === s.value ? null : s.value })} />
        ))}
      </Wrap>
      <Label>Activity level</Label>
      <Wrap>
        {ACTIVITY.map((a) => (
          <Chip
            key={a.value}
            label={a.label}
            selected={draft.activityLevel === a.value}
            onPress={() => set({ activityLevel: draft.activityLevel === a.value ? null : a.value })}
          />
        ))}
      </Wrap>
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
