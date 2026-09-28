import { pageTitle } from "@/brand.ts";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import { PageHeader } from "@/components/ui.tsx";
export default function Organizations() {
  return (
    <>
      <title>{pageTitle("Organizations")}</title>
      <PageHeader
        title="Organizations"
        description="Choose the team you want to work with."
      />
      <OrganizationPicker />
    </>
  );
}
