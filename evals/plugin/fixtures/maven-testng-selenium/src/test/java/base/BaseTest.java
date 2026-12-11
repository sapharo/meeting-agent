package base;

import java.time.Duration;

import org.openqa.selenium.By;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.chrome.ChromeDriver;
import org.openqa.selenium.chrome.ChromeOptions;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;
import org.testng.annotations.AfterMethod;
import org.testng.annotations.BeforeMethod;

public abstract class BaseTest {

    protected static final String BASE_URL = "https://app.example.test";
    protected WebDriver driver;

    @BeforeMethod
    public void setUp() {
        ChromeOptions options = new ChromeOptions();
        // Headless yalnız CI-da: lokalda brauzer görünür
        if (System.getenv("CI") != null) {
            options.addArguments("--headless=new");
        }
        driver = new ChromeDriver(options);
        driver.manage().window().maximize();
        driver.get(BASE_URL);
        // açılış ekranı (splash) yox olana qədər gözlə
        waitFor(10).until(ExpectedConditions.invisibilityOfElementLocated(By.id("splash")));
    }

    @AfterMethod(alwaysRun = true)
    public void tearDown() {
        if (driver != null) {
            driver.quit();
        }
    }

    protected WebDriverWait waitFor(int seconds) {
        return new WebDriverWait(driver, Duration.ofSeconds(seconds));
    }

    protected WebElement visible(By locator) {
        return waitFor(10).until(ExpectedConditions.visibilityOfElementLocated(locator));
    }

    protected boolean invisible(By locator) {
        return waitFor(10).until(ExpectedConditions.invisibilityOfElementLocated(locator));
    }

    protected void clickWhenReady(By locator) {
        waitFor(10).until(ExpectedConditions.elementToBeClickable(locator)).click();
    }
}
