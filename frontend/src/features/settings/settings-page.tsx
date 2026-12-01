import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { ConnectedExtensionsSection } from "./connected-extensions-section";
import { CaptureSettingsSection } from "./capture-settings-section";
import { DiscoverySettingsSection } from "./discovery-settings-section";
import { KeywordSettingsSection } from "./keyword-settings-section";
import { StorageSection } from "./storage-section";

export function SettingsPage() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="CONFIGURATION"
        title="Settings"
        description="Configure global application rules and video filtering."
      />
      <DiscoverySettingsSection />
      <KeywordSettingsSection kind="inclusion" />
      <KeywordSettingsSection kind="exclusion" />
      <ConnectedExtensionsSection />
      <CaptureSettingsSection />
      <StorageSection />
    </PageContainer>
  );
}
