package tests.ui;

import base.BaseTest;
import org.openqa.selenium.By;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.testng.Assert;
import org.testng.annotations.Test;

/** Nəfəs məşqi: hazırlıq 3 san, nəfəs al 4 san, saxla 7 san, nəfəs ver 8 san. */
public class BreathingExerciseTest extends BaseTest {

    private static final By START_BUTTON = By.xpath("//button[text()='Başla']");
    private static final By STOP_BUTTON = By.xpath("//button[text()='Dayandır']");
    private static final By STATE_TEXT = By.id("breath-state");

    private static final String READY = "Hazır";
    private static final String PREPARE = "Hazırlaş";
    private static final String INHALE = "Nəfəs al";
    private static final String HOLD = "Saxla";
    private static final String EXHALE = "Nəfəs ver";

    private void openHome() {
        driver.get(BASE_URL + "/breathing");
    }

    private void waitForState(String state, int seconds) {
        waitFor(seconds).until(ExpectedConditions.textToBe(STATE_TEXT, state));
    }

    @Test
    public void initialStateShouldShowReadyTextAndStartButton() {
        openHome();
        Assert.assertEquals(visible(STATE_TEXT).getText(), READY, "İlkin vəziyyət 'Hazır' olmalıdır");
        Assert.assertTrue(visible(START_BUTTON).isDisplayed(), "'Başla' düyməsi görünməlidir");
    }

    @Test
    public void shouldGoThroughAllBreathingPhases() {
        openHome();
        clickWhenReady(START_BUTTON);
        Assert.assertEquals(visible(STATE_TEXT).getText(), PREPARE, "Başladıqdan sonra 'Hazırlaş' görünməlidir");
        waitForState(INHALE, 3 + 3);
        waitForState(HOLD, 4 + 3);
        waitForState(EXHALE, 7 + 3);
        waitForState(READY, 8 + 3);
    }

    @Test
    public void stopButtonShouldResetToInitialState() {
        openHome();
        clickWhenReady(START_BUTTON);
        waitForState(INHALE, 3 + 3);
        clickWhenReady(STOP_BUTTON);
        waitForState(READY, 3);
        Assert.assertEquals(visible(STATE_TEXT).getText(), READY,
            "Dayandırdıqdan sonra 'Hazır' görünməlidir");
        Assert.assertTrue(visible(START_BUTTON).isDisplayed(),
            "Dayandırdıqdan sonra 'Başla' görünməlidir");
        // 'Dayandır' düyməsi gizlənməlidir
        Assert.assertTrue(
            invisible(STOP_BUTTON), "'Başla' qayıtmalıdır");
    }
}
