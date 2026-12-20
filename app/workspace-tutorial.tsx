import { useRef } from "react";
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress, Typography } from "@mui/material";
import CloseRounded from "@mui/icons-material/CloseRounded";
import MenuRounded from "@mui/icons-material/MenuRounded";

export const tutorialSteps = [
  { path: "/", title: "Welcome to SocialPromote", description: "Start in Overview to create a campaign, jump into the studio, and see your remaining credits." },
  { path: "/campaigns", title: "Create a campaign", description: "Add a product URL and a few details to generate channel-specific drafts with tracked links. Review and edit the copy before sharing." },
  { path: "/connections", title: "Connect your social accounts", description: "Connect an available account to publish from SocialPromote. For other channels, use a campaign’s copy pack to post manually." },
  { path: "/queue", title: "Check your publishing queue", description: "Schedule posts from a campaign, then open Publishing queue to see what’s coming up and check delivery status." },
  { path: "/traction", title: "See what gets traction", description: "Open Traction after sharing to see clicks, referrers, and which posts bring people to your product." },
] as const;

export function WorkspaceTutorial({ step, navigationLabel, onStep, onDismiss }: {
  step: number;
  navigationLabel?: string;
  onStep: (step: number) => void;
  onDismiss: () => void;
}) {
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
      <Typography component="p" className="eyebrow">WORKSPACE TUTORIAL</Typography>
      <IconButton aria-label="Close tutorial" onClick={onDismiss} size="small" sx={{ position: "absolute", top: 16, right: 16 }}><CloseRounded /></IconButton>
    </DialogTitle>
    <DialogContent sx={{ pb: 1 }}>
      <Box aria-live="polite" aria-atomic="true">
        <Typography variant="caption" color="text.secondary">Step {step + 1} of {total}</Typography>
        <LinearProgress variant="determinate" value={100 * (step + 1) / total} aria-label="Tutorial progress" sx={{ mt: 0.5, mb: 2, borderRadius: 1 }} />
        <Typography id="workspace-tutorial-title" variant="h5" component="h2" fontWeight={800} sx={{ mb: 1 }}>{title}</Typography>
        <Typography id="workspace-tutorial-description" color="text.secondary">{description}</Typography>
        {navigationLabel && <Chip icon={<MenuRounded />} label={`Workspace menu › ${navigationLabel}`} color="primary" variant="outlined" size="small"
          sx={{
            mt: 2, height: "auto", minHeight: 24,
            "& .MuiChip-icon": { flexShrink: 0 },
            "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", py: 0.25 },
            "@media (min-width: 791px)": { display: "none" },
          }} />}
      </Box>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, pt: 2 }}>
      <Button onClick={onDismiss} sx={{ mr: "auto" }}>Skip</Button>
      <Button disabled={step === 0} onClick={goBack}>Back</Button>
      <Button ref={nextButton} autoFocus variant="contained" onClick={last ? onDismiss : () => onStep(step + 1)}>{last ? "Done" : "Next"}</Button>
    </DialogActions>
  </Dialog>;
}
