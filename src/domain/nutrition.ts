/**
 * Nutrition: daily totals, goals and per-meal totals. Individual food names are not returned
 * (their schema is not documented and they are free text).
 */
import type { NormalizeContext } from './context.js';
import { code, measured, round } from './values.js';

type Content = {
  calories: number | null;
  carbs: number | null;
  protein: number | null;
  fat: number | null;
} | null;

function macros(c: Content) {
  return {
    kcal: round(measured(c?.calories)),
    carbsGrams: round(measured(c?.carbs), 1),
    proteinGrams: round(measured(c?.protein), 1),
    fatGrams: round(measured(c?.fat), 1),
  };
}

export function normalizeNutrition(
  body: {
    mealDate: string | null;
    dailyNutritionContent: Content;
    dailyNutritionGoals: {
      calories: number | null;
      carbs: number | null;
      protein: number | null;
      fat: number | null;
      adjustedCalories: number | null;
    } | null;
    mealDetails:
      | {
          meal: {
            mealId: number | null;
            mealName: string | null;
            defaultMealName: string | null;
            mealIndex: number | null;
          } | null;
          mealNutritionContent: Content;
          loggedFoods: unknown[] | null;
        }[]
      | null;
  },
  ctx: NormalizeContext,
) {
  const totals = macros(body.dailyNutritionContent);
  const meals = (body.mealDetails ?? []).map((m, i) => ({
    mealId: m.meal?.mealId ?? null,
    // Default meal names are Garmin keys; custom names are user text, returned only with
    // GARMIN_ALLOW_FREE_TEXT=true.
    name:
      code(m.meal?.defaultMealName) ??
      (ctx.allowFreeText ? ctx.text.take(`data.meals[${String(i)}].name`, m.meal?.mealName) : null),
    loggedFoodCount: m.loggedFoods?.length ?? 0,
    ...macros(m.mealNutritionContent),
  }));
  const goals = body.dailyNutritionGoals;
  const logged = totals.kcal !== null || meals.some((m) => m.loggedFoodCount > 0);
  return {
    date: body.mealDate,
    logged,
    totals,
    goals:
      goals === null ? null : { ...macros(goals), adjustedKcal: round(measured(goals.adjustedCalories)) },
    meals,
  };
}

export const NUTRITION_UNITS = { '*kcal / *Kcal': 'kilocalories', '*Grams': 'grams' };
