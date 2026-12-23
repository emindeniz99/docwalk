import { RotateCcw } from "lucide-react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import "../annotate/clearMarks.css";
import { m } from "../paraglide/messages.js";

interface ResetLayoutDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/**
 * Asks before the map's layout goes back to the column (decision 158), in
 * the shape and look of "Delete saved marks" (decision 105). Cancel has the
 * focus, so an Enter on a dialog opened by mistake resets nothing.
 */
export function ResetLayoutDialog({ isOpen, onOpenChange, onConfirm }: ResetLayoutDialogProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="docwalk-marks-overlay"
    >
      <Modal className="docwalk-marks-modal">
        <Dialog role="alertdialog" className="docwalk-marks-dialog">
          {({ close }) => (
            <>
              <Heading slot="title" className="docwalk-marks-title">
                {m.map_layout_reset_title()}
              </Heading>
              <p className="docwalk-marks-body">{m.map_layout_reset_body()}</p>
              <div className="docwalk-marks-actions">
                <Button
                  data-variant="primary"
                  className="docwalk-button"
                  onPress={() => {
                    close();
                    onConfirm();
                  }}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  {m.map_layout_reset_confirm()}
                </Button>
                <Button slot="close" className="docwalk-button" autoFocus>
                  {m.cancel()}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
