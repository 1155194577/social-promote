import { useRef } from "react";
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress, Typography } from "@mui/material";
import CloseRounded from "@mui/icons-material/CloseRounded";
import MenuRounded from "@mui/icons-material/MenuRounded";
import { useLanguage } from "./i18n";

export const tutorialSteps = [
  { path: "/", title: "tutorial.welcome", description: "tutorial.overviewNote" },
  { path: "/campaigns", title: "overview.createCampaign", description: "tutorial.campaignNote" },
  { path: "/connections", title: "tutorial.connect", description: "tutorial.connectionsNote" },
  { path: "/queue", title: "tutorial.queue", description: "tutorial.queueNote" },
  { path: "/traction", title: "tutorial.traction", description: "tutorial.tractionNote" },
] as const;

export function WorkspaceTutorial({ step, navigationLabel, onStep, onDismiss }: {
  step: number;
  navigationLabel?: string;
  onStep: (step: number) => void;
  onDismiss: () => void;
}) {
  const { t } = useLanguage();
  const { title, description } = tutorialSteps[step];
  const total = tutorialSteps.length;
  const last = step === total - 1;
  const nextButton = useRef<HTMLButtonElement>(null);
  function goBack() {
    if (step === 1) nextButton.current?.focus();
    onStep(step - 1);
  }
  return <Dialog open onClose={onDismiss} fullWidth maxWidth="xs"
    aria-labelledby="workspace-tutorial-title" aria-describedby="workspace-tutorial-description"
    slotProps={{
      backdrop: { sx: { bgcolor: "rgba(23, 32, 57, .25)" } },
      container: { sx: { "@media (min-width: 791px)": { pl: "244px" } } },
    }}>
    <DialogTitle component="div" sx={{ pr: 7, pb: 1 }}>
      <Typography component="p" className="eyebrow">{t("tutorial.label")}</Typography>
      <IconButton aria-label={t("tutorial.close")} onClick={onDismiss} size="small" sx={{ position: "absolute", top: 16, right: 16 }}><CloseRounded /></IconButton>
    </DialogTitle>
    <DialogContent sx={{ pb: 1 }}>
      <Box aria-live="polite" aria-atomic="true">
        <Typography variant="caption" color="text.secondary">{t("tutorial.step", { step: step + 1, total })}</Typography>
        <LinearProgress variant="determinate" value={100 * (step + 1) / total} aria-label={t("tutorial.progress")} sx={{ mt: 0.5, mb: 2, borderRadius: 1 }} />
        <Typography id="workspace-tutorial-title" variant="h5" component="h2" fontWeight={800} sx={{ mb: 1 }}>{t(title)}</Typography>
        <Typography id="workspace-tutorial-description" color="text.secondary">{t(description)}</Typography>
        {navigationLabel && <Chip icon={<MenuRounded />} label={t("tutorial.menu", { destination: navigationLabel })} color="primary" variant="outlined" size="small"
          sx={{
            mt: 2, height: "auto", minHeight: 24,
            "& .MuiChip-icon": { flexShrink: 0 },
            "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", py: 0.25 },
            "@media (min-width: 791px)": { display: "none" },
          }} />}
      </Box>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, pt: 2 }}>
      <Button onClick={onDismiss} sx={{ mr: "auto" }}>{t("tutorial.skip")}</Button>
      <Button disabled={step === 0} onClick={goBack}>{t("common.back")}</Button>
      <Button ref={nextButton} autoFocus variant="contained" onClick={last ? onDismiss : () => onStep(step + 1)}>{t(last ? "tutorial.done" : "tutorial.next")}</Button>
    </DialogActions>
  </Dialog>;
}
