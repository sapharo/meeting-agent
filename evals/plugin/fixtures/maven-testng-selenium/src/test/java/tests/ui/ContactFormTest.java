package tests.ui;

import base.BaseTest;
import org.openqa.selenium.By;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.testng.Assert;
import org.testng.annotations.Test;

public class ContactFormTest extends BaseTest {

    private static final By NAME = By.id("contact-name");
    private static final By EMAIL = By.id("contact-email");
    private static final By MESSAGE = By.id("contact-message");
    private static final By SUBMIT = By.cssSelector("form#contact button[type='submit']");
    private static final By SUCCESS = By.cssSelector(".contact-success");

    private void openContact() {
        driver.get(BASE_URL + "/contact");
    }

    @Test
    public void validFormShouldShowSuccessMessage() {
        openContact();
        visible(NAME).sendKeys("Test İstifadəçi");
        visible(EMAIL).sendKeys("qa@example.test");
        visible(MESSAGE).sendKeys("Salam, bu test mesajıdır.");
        clickWhenReady(SUBMIT);
        Assert.assertTrue(visible(SUCCESS).isDisplayed(), "Uğur mesajı görünməlidir");
    }

    @Test
    public void submitButtonShouldBeDisabledForEmptyForm() {
        openContact();
        Assert.assertFalse(
            waitFor(5).until(ExpectedConditions.presenceOfElementLocated(SUBMIT)).isEnabled(),
            "Boş formda göndər düyməsi aktiv olmamalıdır");
    }
}
