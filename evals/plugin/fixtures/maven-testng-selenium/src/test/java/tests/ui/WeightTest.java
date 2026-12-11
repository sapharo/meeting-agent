package tests.ui;

import base.BaseTest;
import org.openqa.selenium.By;
import org.testng.Assert;
import org.testng.annotations.Test;

/** Çəki kalkulyatoru: kq daxil edilir, BMI və kateqoriya göstərilir. */
public class WeightTest extends BaseTest {

    private static final By WEIGHT = By.id("weight-kg");
    private static final By HEIGHT = By.id("height-cm");
    private static final By CALCULATE = By.xpath("//button[text()='Hesabla']");
    private static final By RESULT = By.id("bmi-result");
    private static final By ERROR = By.cssSelector(".field-error");

    private void openCalculator() {
        driver.get(BASE_URL + "/weight");
    }

    private void calculate(String kg, String cm) {
        visible(WEIGHT).clear();
        visible(WEIGHT).sendKeys(kg);
        visible(HEIGHT).clear();
        visible(HEIGHT).sendKeys(cm);
        clickWhenReady(CALCULATE);
    }

    @Test
    public void normalWeightShouldShowBmi() {
        openCalculator();
        calculate("70", "175");
        Assert.assertEquals(visible(RESULT).getText(), "22.9", "70 kq / 175 sm üçün BMI 22.9 olmalıdır");
    }

    @Test
    public void zeroWeightShouldShowError() {
        // FƏRZİYYƏ: tələb sənədi yoxdur, 0 kq-ın xəta verməsi güman edilir
        openCalculator();
        calculate("0", "175");
        Assert.assertTrue(visible(ERROR).isDisplayed(), "0 kq üçün xəta görünməlidir");
    }

    @Test
    public void negativeWeightShouldShowError() {
        // FƏRZİYYƏ: mənfi çəki üçün davranış təsvir olunmayıb
        openCalculator();
        calculate("-5", "175");
        Assert.assertEquals(visible(ERROR).getText(), "Çəki müsbət olmalıdır");
    }

    @Test
    public void decimalWeightShouldBeAccepted() {
        // FƏRZİYYƏ: onluq kəsr (70.5) qəbul olunmalıdır
        openCalculator();
        calculate("70.5", "175");
        Assert.assertEquals(visible(RESULT).getText(), "23.0");
    }
}
