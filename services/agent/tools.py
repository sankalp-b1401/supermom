"""Agent tools v1 (plan §F5 "Tools"): get_profile, search_recipes, get_recipe.

Built per request around a Book for the verified user, so the user id is bound server-side (a closure) and never
an argument the model could change. Each tool has a friendly status line the app shows while it runs.
"""

from __future__ import annotations

from strands import tool

from services.agent.book import Book

STATUS = {
    "get_profile": "Checking your preferences…",
    "search_recipes": "Checking your recipe book…",
    "get_recipe": "Opening the recipe…",
}


def build(book: Book, allergies: list[str]) -> list:
    @tool
    def get_profile() -> dict:
        """The cook's profile: name, diet, allergies, dislikes, home cuisine, household size and kitchen equipment
        (burners, cooktop, pressure cooker, oven, microwave, air fryer, mixer). Fields they skipped are missing."""
        return book.profile()

    @tool
    def search_recipes(
        query: str | None = None,
        max_total_minutes: int | None = None,
        include_ingredients: list[str] | None = None,
        exclude_ingredients: list[str] | None = None,
        tags: list[str] | None = None,
        course: str | None = None,
        diet: str | None = None,
        limit: int = 5,
    ) -> dict:
        """Search the cook's own recipe book. Returns ranked summaries (recipe_id, title, total minutes, servings,
        kcal and protein per serving, course, tags, how often cooked, why it matched). Recipes containing the
        cook's allergens are always left out.

        Args:
            query: Words to match in the title, tags, cuisine, description or ingredients ("dal", "punjabi lunch").
                Leave empty to list recipes that pass the other filters.
            max_total_minutes: Only recipes that take at most this long in total.
            include_ingredients: Only recipes that use all of these ("paneer").
            exclude_ingredients: Leave out recipes that use any of these.
            tags: Only recipes with at least one of these tags ("mom's", "sunday").
            course: breakfast, main, side, snack, sweet, drink or soup.
            diet: vegetarian, eggetarian, vegan or jain.
            limit: How many to return (1–10).
        """
        found = book.search(query, max_total_minutes, include_ingredients, exclude_ingredients, tags, course, diet,
                            limit, allergies=allergies)
        if not found:
            return {"results": [], "note": f"No match in their book of {len(book.recipes())} recipes. "
                                            "Suggest your own idea and mark it as new."}
        return {"results": found}

    @tool
    def get_recipe(recipe_id: str) -> dict:
        """One recipe from the cook's book in full: ingredients with amounts, steps in order with durations and the
        equipment each step needs, notes.

        Args:
            recipe_id: The recipe_id from search_recipes.
        """
        r = book.recipe(recipe_id)
        return r if r else {"error": "No recipe with that id in their book."}

    return [get_profile, search_recipes, get_recipe]
