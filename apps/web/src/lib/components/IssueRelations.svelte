<script lang="ts">
import X from "@lucide/svelte/icons/x";
import { Button, Select } from "@sivir-ui/svelte";
import { RELATION_SIDE_LABELS, RELATION_SIDES, type RelationSide } from "@tail/domain";
import type { RelatedIssue } from "@tail/server";
import { MENU_SCROLL } from "#lib/menu-class.ts";
import { postAction } from "#lib/post-action.ts";
import IssuePicker from "./IssuePicker.svelte";
import RelatedIssueLink from "./RelatedIssueLink.svelte";

let {
  relations,
  hidden,
  self,
  candidates,
  editable,
}: {
  relations: Record<RelationSide, RelatedIssue[]>;
  hidden: number;
  self: string;
  candidates: string;
  editable: boolean;
} = $props();

let side = $state<RelationSide>("blocked_by");
const any = $derived(RELATION_SIDES.some((s) => relations[s].length > 0) || hidden > 0);
const related = $derived([self, ...RELATION_SIDES.flatMap((s) => relations[s].map((i) => i.id))]);

const relate = (otherId: string, remove: boolean) =>
  postAction(
    "?/relate",
    { side, otherId, ...(remove && { remove: "1" }) },
    remove ? "Couldn't remove the relation" : "Couldn't add the relation",
  );
</script>

{#if any || editable}
  <section
    aria-labelledby="relations"
    class="flex flex-col gap-3 border-t border-border pt-6"
    data-relations
  >
    <h2 id="relations" class="font-medium">Relations</h2>
    {#each RELATION_SIDES as group (group)}
      {#if relations[group].length}
        <div class="flex flex-col gap-1" data-relation={group}>
          <h3 class="text-foreground-muted">{RELATION_SIDE_LABELS[group]}</h3>
          <ul class="flex flex-col">
            {#each relations[group] as other (other.id)}
              <li class="flex items-center gap-1">
                <RelatedIssueLink issue={other} />
                {#if editable}
                  <Button
                    variant="ghost"
                    size="icon"
                    class="size-7 shrink-0"
                    aria-label="Remove {RELATION_SIDE_LABELS[group].toLowerCase()} {other.key}"
                    onclick={() => {
                      side = group;
                      void relate(other.id, true);
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </Button>
                {/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    {/each}
    {#if hidden > 0}
      <p class="text-foreground-muted">
        {hidden === 1 ? "One related issue is" : `${hidden} related issues are`} in projects you
        can't see.
      </p>
    {/if}
    {#if editable}
      <div class="flex flex-wrap items-center gap-2">
        <Select.Root value={side} onValueChange={(next) => (side = next as RelationSide)}>
          <Select.Trigger aria-label="Relation" variant="outline" size="sm" class="w-40">
            {RELATION_SIDE_LABELS[side]}
          </Select.Trigger>
          <Select.Content class={MENU_SCROLL}>
            {#each RELATION_SIDES as option (option)}
              <Select.Item value={option} label={RELATION_SIDE_LABELS[option]}>
                {RELATION_SIDE_LABELS[option]}
              </Select.Item>
            {/each}
          </Select.Content>
        </Select.Root>
        <IssuePicker
          url={candidates}
          placeholder="Pick an issue"
          exclude={related}
          onpick={(issue) => relate(issue.id, false)}
        />
      </div>
    {/if}
  </section>
{/if}
