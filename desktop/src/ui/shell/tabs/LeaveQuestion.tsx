import { StillChangingModal, useLeaveQuestion, useWindowCloseGuard } from "../../shared/workspace";

/** Asks before a tab, or the window, closes in the middle of something that cannot be taken up again. */
export function LeaveQuestion() {
  useWindowCloseGuard();
  const { question, onStay } = useLeaveQuestion();
  return question ? <StillChangingModal messages={question.messages} onStay={onStay} onStop={question.onStop} /> : null;
}
