/** Remember only edited prompts, separately for each resource type. */
export function createPromptMemory() {
  const prompts = new Map<string, string>();
  return {
    initial(resourceType: string) {
      return (
        prompts.get(resourceType) ??
        `Read the GitLab ${resourceType === "gitlab-epic" ? "epic" : "issue"} below, investigate it and give me ways to address it.`
      );
    },
    remember(resourceType: string, value: string, edited: boolean) {
      if (edited) prompts.set(resourceType, value);
    },
  };
}
export const promptMemory = createPromptMemory();
