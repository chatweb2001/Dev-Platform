# Minecraft pack generator

This Node.js tool reads a JSON design spec and writes a Java Edition datapack, a resource pack, and an HTML preview.

## Run

From the repository root:

```powershell
node plugins/minecraft/generate.mjs plugins/minecraft/spec.example.json out
node plugins/minecraft/test.mjs plugins/minecraft/spec.example.json out
```

Add `--watch` to regenerate the output when the spec file changes. The output includes:
- Resource pack item/block textures and item models.
- Armor textures/equipment definitions and give functions (targeting the item/equipment component format documented by this generator).
- Shaped/shapeless recipes and datapack functions.
- Flat custom dimensions from layer definitions.
- Seed-based small or large terrain maps (up to 256 by 256 in the test limit).
- Structure operations using fill/set commands.
- Texture animation metadata and optional OGG sounds.
- `preview.html` with an isometric canvas, texture gallery, animated texture frames, and sound controls.

Sound files are resolved relative to the directory containing the spec. Example:

`"sounds": [{ "id": "ambient", "file": "assets/ambient.ogg" }]`

## Limits and safe testing

The HTML preview is a generated illustration, not an embedded Minecraft client. Load the generated packs into a disposable test world and run the generated functions there before using them in an existing world. The generated block visuals currently use item-display entities; they are not a complete custom collision/block-state implementation.

This generator does not yet create full custom mob/player character rigs, skeletal animation controllers, or in-game character AI. Those require a version-matched mod/plugin stack (for example, a Fabric/Forge/NeoForge or server plugin integration with a compatible entity/model library) and are a separate implementation stage.
