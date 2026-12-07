<script lang="ts">
  import tilesUrl from "../assets/painted-tiles.png";
  import { TILE_COUNT, tilePosition } from "../game/tiles";

  interface Props {
    tile: number;
    size?: string;
  }

  let { tile, size = "2rem" }: Props = $props();
</script>

<span
  class="tile"
  aria-hidden="true"
  style:width={size}
  style:height={size}
  style:background-image="url({tilesUrl})"
  style:background-size="{TILE_COUNT * 100}% 100%"
  style:background-position={tilePosition(tile)}
></span>

<style>
  .tile {
    display: inline-block;
    flex: none;
    background-repeat: no-repeat;
  }
</style>
