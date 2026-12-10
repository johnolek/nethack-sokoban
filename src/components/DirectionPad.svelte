<script lang="ts">
  import {
    IconArrowDown,
    IconArrowDownLeft,
    IconArrowDownRight,
    IconArrowLeft,
    IconArrowRight,
    IconArrowUp,
    IconArrowUpLeft,
    IconArrowUpRight,
  } from "@tabler/icons-svelte-runes";
  import type { Component } from "svelte";
  import type { Direction } from "../game/engine";

  interface Props {
    /** The direction pressed, as seen on screen */
    onmove: (direction: Direction) => void;
    /** Screen directions where a step would push a boulder */
    pushDirections: Direction[];
    /** The screen direction a swipe in progress would step on lift */
    pendingDirection: Direction | null;
  }

  let { onmove, pushDirections, pendingDirection }: Props = $props();

  const BUTTONS: { direction: Direction; label: string; icon: Component }[] = [
    { direction: "y", label: "Up left", icon: IconArrowUpLeft },
    { direction: "k", label: "Up", icon: IconArrowUp },
    { direction: "u", label: "Up right", icon: IconArrowUpRight },
    { direction: "h", label: "Left", icon: IconArrowLeft },
    { direction: "l", label: "Right", icon: IconArrowRight },
    { direction: "b", label: "Down left", icon: IconArrowDownLeft },
    { direction: "j", label: "Down", icon: IconArrowDown },
    { direction: "n", label: "Down right", icon: IconArrowDownRight },
  ];
</script>

<div class="pad">
  {#each BUTTONS as button, index (button.direction)}
    {#if index === 4}
      <span class="center" aria-hidden="true"></span>
    {/if}
    {@const pushes = pushDirections.includes(button.direction)}
    <button
      type="button"
      class:push={pushes}
      class:pending={button.direction === pendingDirection}
      aria-label={pushes ? `${button.label}, pushes a boulder` : button.label}
      onclick={() => onmove(button.direction)}
    >
      <button.icon size={22} />
    </button>
  {/each}
</div>

<style>
  .pad {
    display: grid;
    grid-template-columns: repeat(3, 3.25rem);
    grid-template-rows: repeat(3, 3.25rem);
    gap: 0.3rem;
    touch-action: manipulation;
  }

  button {
    display: grid;
    place-items: center;
    border-radius: 0.6rem;
    border: 1px solid var(--line);
    background: var(--raised);
    color: var(--text);
    padding: 0;
  }

  button:active {
    background: var(--pressed);
  }

  button.push {
    border-color: var(--push);
    box-shadow: inset 0 0 0 2px var(--push);
    color: var(--push);
  }

  button.pending {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
</style>
