<script lang="ts">
  import { fade } from "svelte/transition";
  import { ROLES, type Role, type Sex } from "../game/storage";
  import { heroTile } from "../game/tiles";
  import TileImage from "./TileImage.svelte";

  interface Props {
    role: Role;
    sex: Sex;
    onrole: (role: Role) => void;
    onsex: (sex: Sex) => void;
    fadeMs?: number;
  }

  let { role, sex, onrole, onsex, fadeMs = 150 }: Props = $props();

  const PANEL_GAP_PX = 6;

  const ROLE_NAMES: Record<Role, string> = {
    archeologist: "Archeologist",
    barbarian: "Barbarian",
    caveDweller: "Cave Dweller",
    healer: "Healer",
    knight: "Knight",
    monk: "Monk",
    cleric: "Cleric",
    ranger: "Ranger",
    rogue: "Rogue",
    samurai: "Samurai",
    tourist: "Tourist",
    valkyrie: "Valkyrie",
    wizard: "Wizard",
  };

  let open = $state(false);
  let panelTopPx = $state(0);
  let picker: HTMLDivElement;
  let button: HTMLButtonElement;

  /** Opens the panel just below the button, centered on screen to stay inside a phone screen */
  function toggle(): void {
    panelTopPx = button.getBoundingClientRect().bottom + PANEL_GAP_PX;
    open = !open;
  }

  function choose(choice: Role): void {
    onrole(choice);
    open = false;
  }

  function closeOnOutsideClick(event: MouseEvent): void {
    if (open && !picker.contains(event.target as Node)) open = false;
  }

  function closeOnEscape(event: KeyboardEvent): void {
    if (open && event.key === "Escape") open = false;
  }
</script>

<svelte:window onclick={closeOnOutsideClick} onkeydown={closeOnEscape} />

<div class="role-picker" bind:this={picker} style:--panel-top="{panelTopPx}px">
  <button
    type="button"
    class="current"
    aria-haspopup="true"
    aria-expanded={open}
    bind:this={button}
    onclick={toggle}
  >
    <TileImage tile={heroTile(role, sex)} size="1.6rem" />
    {ROLE_NAMES[role]}
  </button>
  {#if open}
    <div class="panel" transition:fade={{ duration: fadeMs }}>
      <div class="sexes" role="group" aria-label="Sex">
        <button type="button" aria-pressed={sex === "male"} onclick={() => onsex("male")}>Male</button>
        <button type="button" aria-pressed={sex === "female"} onclick={() => onsex("female")}>Female</button>
      </div>
      <div class="roles" role="group" aria-label="Role">
        {#each ROLES as choice (choice)}
          <button type="button" class="role" aria-pressed={choice === role} onclick={() => choose(choice)}>
            <TileImage tile={heroTile(choice, sex)} size="2.5rem" />
            {ROLE_NAMES[choice]}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .role-picker {
    position: relative;
  }

  button {
    font: inherit;
    border: 1px solid var(--line);
    background: var(--raised);
    color: var(--text);
    border-radius: 0.45rem;
    touch-action: manipulation;
  }

  .current {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.15rem 0.6rem 0.15rem 0.3rem;
    height: 100%;
  }

  .panel {
    position: fixed;
    z-index: 10;
    top: var(--panel-top);
    left: 50%;
    transform: translateX(-50%);
    width: min(22rem, calc(100vw - 1.5rem));
    /* A panel taller than the room under its button scrolls */
    max-height: calc(100dvh - var(--panel-top) - 0.75rem);
    overflow-y: auto;
    padding: 0.5rem;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    background: var(--page);
    box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.25);
  }

  .sexes {
    display: flex;
    gap: 0.25rem;
    margin-bottom: 0.5rem;
  }

  .sexes button {
    padding: 0.25rem 0.7rem;
  }

  .roles {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.3rem;
  }

  .role {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
    padding: 0.35rem 0.2rem;
    font-size: 0.8rem;
  }

  button[aria-pressed="true"] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .role :global(.tile) {
    background-color: #000;
    border-radius: 0.3rem;
  }

  /* A phone on its side is shorter than three columns of roles */
  @media (orientation: landscape) and (max-height: 540px) {
    .panel {
      --panel-top: 0.75rem;
      width: min(36rem, calc(100vw - 1.5rem));
    }

    .roles {
      grid-template-columns: repeat(5, 1fr);
    }
  }
</style>
